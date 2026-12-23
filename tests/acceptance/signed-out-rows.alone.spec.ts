import type { Locator, Page } from "@playwright/test";
import { asc, eq } from "drizzle-orm";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getDb } from "../../server/db/index.ts";
import {
  chapterSettings,
  eventChairCredits,
  eventCredits,
  events,
} from "../../server/db/schema.ts";
import { expect, test } from "../support/test";
import { keepEventsSettings } from "./chapter-settings-helpers";
import { execMemberId } from "./events-helpers";
import { makeMember as makeRow } from "./roster-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  ENDED_ON_SERVER,
  makeMember,
  saveRefusedThenSignIn,
  startSession,
  tag,
  useOwnClientAddress,
} from "./signed-out-helpers";

// The event form's credit rows after signing in again. Chair credit is a
// chapter-wide setting the form reads, so this runs one at a time after the
// other specs and puts it back.
needsDatabase();

let restoreSettings: (() => Promise<void>) | undefined;
test.beforeEach(async ({ context }) => {
  await useOwnClientAddress(context);
  restoreSettings = await keepEventsSettings();
  await getDb()
    .insert(chapterSettings)
    .values({ name: "chairCredit", value: "true" })
    .onConflictDoUpdate({
      target: chapterSettings.name,
      set: { value: "true" },
    });
});
test.afterEach(async () => {
  await restoreSettings?.();
});

async function makeRequirement(name: string) {
  const made = await createRequirement(
    getDb(),
    { memberId: await execMemberId() },
    { name, kind: "hours" },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id as string;
}

async function choose(field: Locator, option: string) {
  await click(field);
  await field.page().getByRole("option", { name: option }).first().click();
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

const list = (page: Page, name: string) =>
  page.getByRole("group", { name, exact: true });

/** Each row of a credit list shows its requirement and amount, and no more rows. */
async function expectRows(
  page: Page,
  listName: string,
  expected: [requirement: string, credit: string][],
) {
  const group = list(page, listName);
  const requirement = group.getByLabel("Requirement", { exact: true });
  await expect(requirement).toHaveCount(expected.length);
  for (const [i, [name, credit]] of expected.entries()) {
    await expect(requirement.nth(i)).toContainText(name);
    await expect(
      group.getByLabel("Credit", { exact: true }).nth(i),
    ).toHaveValue(credit);
  }
}

async function addRow(
  page: Page,
  listName: string,
  /** The list's add button, for a row that isn't there yet. */
  button: string | null,
  index: number,
  requirement: string,
  credit: string,
) {
  const group = list(page, listName);
  if (button) await click(group.getByRole("button", { name: button }));
  await choose(
    group.getByLabel("Requirement", { exact: true }).nth(index),
    requirement,
  );
  await group.getByLabel("Credit", { exact: true }).nth(index).fill(credit);
}

test("Confirm a new event's added attendance, driver and chair credit rows are all back after signing in, and the event is saved once with them", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const member = await makeMember("edit-all-calendars");
  const chairName = `Chair${t}`;
  const chair = await makeRow({ lastName: chairName, signIn: true });
  const service = `Service ${t}`;
  const meetings = `Meetings ${t}`;
  const serviceId = await makeRequirement(service);
  const meetingsId = await makeRequirement(meetings);
  const title = `Rows ${t}`;
  const ATTEND = "Credit for attending";
  const DRIVE = "Credit for drivers";
  const CHAIRS = "Extra credit for chairs";

  await startSession(context, member);
  await page.goto("/events/new");
  await page.getByLabel("Title").fill(title);
  await addRow(page, ATTEND, null, 0, service, "2h");
  await addRow(page, ATTEND, "Add credit", 1, meetings, "30m");
  await addRow(page, DRIVE, "Add credit", 0, service, "1h");
  await pickPerson(page, "Event chairs", chairName);
  await click(
    list(page, CHAIRS).getByRole("button", { name: "Add chair credit" }),
  );
  await choose(
    list(page, CHAIRS).getByLabel("Chair", { exact: true }),
    chairName,
  );
  await addRow(page, CHAIRS, null, 0, meetings, "45m");
  await ENDED_ON_SERVER.end(context, member);

  await saveRefusedThenSignIn(
    page,
    member,
    page.getByRole("button", { name: "Create event" }),
  );
  await expect(page.getByLabel("Title")).toHaveValue(title);
  await expectRows(page, ATTEND, [
    [service, "2h"],
    [meetings, "30m"],
  ]);
  await expectRows(page, DRIVE, [[service, "1h"]]);
  await expectRows(page, CHAIRS, [[meetings, "45m"]]);
  await expect(
    list(page, CHAIRS).getByLabel("Chair", { exact: true }),
  ).toContainText(chairName);
  await shot(page, testInfo, "credit-rows-back");
  const made = () =>
    getDb()
      .select({ id: events.id })
      .from(events)
      .where(eq(events.title, title));
  expect(await made()).toHaveLength(0);

  await click(page.getByRole("button", { name: "Create event" }));
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const saved = await made();
  expect(saved).toHaveLength(1);
  const eventId = saved[0]!.id;
  expect(
    await getDb()
      .select({
        kind: eventCredits.kind,
        requirementId: eventCredits.requirementId,
        amount: eventCredits.amount,
      })
      .from(eventCredits)
      .where(eq(eventCredits.eventId, eventId))
      .orderBy(asc(eventCredits.kind), asc(eventCredits.position)),
  ).toEqual([
    { kind: "attending", requirementId: serviceId, amount: 120 },
    { kind: "attending", requirementId: meetingsId, amount: 30 },
    { kind: "driving", requirementId: serviceId, amount: 60 },
  ]);
  expect(
    await getDb()
      .select({
        memberId: eventChairCredits.memberId,
        requirementId: eventChairCredits.requirementId,
        amount: eventChairCredits.amount,
      })
      .from(eventChairCredits)
      .where(eq(eventChairCredits.eventId, eventId)),
  ).toEqual([{ memberId: chair.id, requirementId: meetingsId, amount: 45 }]);
});
