import { inArray } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { createEvent, linkEvents } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { getDb } from "../../server/db/index.ts";
import { events } from "../../server/db/schema.ts";
import { expect, test } from "../support/test";
import { execMemberId } from "./events-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  ENDED_ON_SERVER,
  makeMember,
  saveRefusedThenSignIn,
  startSession,
  tag,
  useOwnClientAddress,
} from "./signed-out-helpers";

// The events linked and unlinked on Edit event before a session ended: after
// signing in from "You're signed out" the list is as the member left it, and
// saving links exactly those.
//
// Each test makes its own member and events, so parallel tests share nothing.
needsDatabase();

test.beforeEach(({ context }) => useOwnClientAddress(context));

/** An event the executive board member organises, `days` days from now. */
async function makePart(title: string, days: number) {
  const db = getDb();
  const actor = { memberId: await execMemberId() };
  const requirement = await createRequirement(db, actor, {
    name: `Service ${tag()}`,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const { timeZone } = await getChapterSettings(db);
  const wall = (hours: number) =>
    formatChapterTime(
      new Date(Date.now() + hours * 3_600_000),
      timeZone,
      "yyyy-MM-dd'T'HH:mm",
    );
  const made = await createEvent(db, actor, {
    title,
    starts: wall(days * 24),
    ends: wall(days * 24 + 2),
    attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  return { id: made.data.id as string, title };
}

async function addLinked(page: Page, title: string) {
  await click(
    page.getByRole("main").getByRole("button", { name: "Add an event" }),
  );
  await expect(
    page.getByRole("combobox", { name: "Search events" }),
  ).toBeFocused();
  await page.keyboard.type(title);
  await click(
    page
      .getByRole("option", { name: new RegExp(title) })
      .filter({ visible: true })
      .first(),
  );
  const done = page.getByRole("button", { name: "Done" });
  if (isPhone(page) && (await done.isVisible())) await click(done);
  // It can't be opened again while it's still closing.
  await expect(
    page.getByRole("combobox", { name: "Search events" }),
  ).toHaveCount(0);
}

test("Confirm a linked event removed and two added are still so after signing in, and saving links exactly those", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const here = await makePart(`Here ${t}`, 10);
  const old = await makePart(`Old part ${t}`, 11);
  const first = await makePart(`First new ${t}`, 12);
  const second = await makePart(`Second new ${t}`, 13);
  const linked = await linkEvents(
    getDb(),
    { memberId: await execMemberId() },
    { eventIds: [here.id, old.id], name: `Set ${t}` },
  );
  expect(linked.ok, JSON.stringify(linked)).toBe(true);
  const member = await makeMember("edit-all-calendars");
  const remove = (title: string) =>
    page
      .getByRole("main")
      .getByRole("button", { name: `Remove ${title}`, exact: true });
  const links = async () => {
    const rows = await getDb()
      .select({ id: events.id, linkId: events.linkId })
      .from(events)
      .where(inArray(events.id, [here.id, old.id, first.id, second.id]));
    const byId = new Map(rows.map((r) => [r.id, r.linkId]));
    return [here, old, first, second].map((part) => byId.get(part.id)!);
  };
  const before = await links();

  await startSession(context, member);
  await page.goto(`/events/${here.id}/edit`);
  await click(remove(old.title));
  await expect(remove(old.title)).toHaveCount(0);
  await addLinked(page, first.title);
  await addLinked(page, second.title);
  await expect(remove(second.title)).toBeVisible();
  await ENDED_ON_SERVER.end(context, member);

  await saveRefusedThenSignIn(
    page,
    member,
    page.getByRole("button", { name: "Save changes" }),
  );
  await expect(remove(first.title)).toBeVisible();
  await expect(remove(second.title)).toBeVisible();
  await expect(remove(old.title)).toHaveCount(0);
  await shot(page, testInfo, "linked-events-back");
  expect(await links()).toEqual(before);

  await click(page.getByRole("button", { name: "Save changes" }));
  await expect
    .poll(async () => {
      const [own, gone, a, b] = await links();
      return own !== null && a === own && b === own && gone === null;
    })
    .toBe(true);
});
