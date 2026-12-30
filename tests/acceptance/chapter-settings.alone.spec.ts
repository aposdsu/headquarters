import type { Locator, Page, TestInfo } from "@playwright/test";
import { signIn } from "../support/auth";
import { checkAccessibility, test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { behindEmailLine } from "../../lib/behind-email.ts";
import { addDays } from "../../lib/term-dates.ts";
import { groups, positionHolders, positions } from "../../server/db/schema.ts";
import { THIS_TERM, main, makeMember, tag } from "./roster-helpers";
import {
  holdChapterSettings,
  keepGeneralSettings,
} from "./chapter-settings-helpers";
import { makeAudienceEvent } from "./events-helpers";
import {
  holdSetupState,
  savedPosition,
  setPositions,
} from "./setup-checklist-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { SERVER_ACCOUNTS } from "../support/google-accounts";
import { REFUSED_PAGE } from "./refused-page";

// Settings, Chapter, "Treasurer and President" (/settings/chapter/positions),
// and the confirmation the setup step shares with it once setup is finished.
//
// The last tests here are Settings, Chapter, General's "Address for replies":
// where replies to HQ's emails go.
//
// SHARED STATE: the two positions are one setting for the whole chapter, so
// each test holds the setup lock, chooses positions of its own (with holders of
// its own, so the confirmation names only them) and puts back what was there.

needsDatabase();

const ADDRESS = "/settings/chapter/positions";

type Office = { id: string; name: string; holder: string | null };

let release: (() => Promise<void>) | undefined;
let restore: (() => Promise<void>) | undefined;
let groupId: string | undefined;

test.beforeEach(async ({}, testInfo) => {
  if (!process.env.DATABASE_URL) return;
  release = await holdSetupState(testInfo);
});
test.afterEach(async () => {
  try {
    await restore?.();
    if (groupId) {
      const { $client } = getDb();
      await $client.query(
        "delete from position_holders where position_id in (select id from positions where group_id = $1)",
        [groupId],
      );
      await $client.query("delete from positions where group_id = $1", [
        groupId,
      ]);
      await $client.query("delete from groups where id = $1", [groupId]);
    }
  } finally {
    await release?.();
    restore = release = groupId = undefined;
  }
});

/** A group of this test's own, and a maker of positions in it. */
async function offices() {
  const db = getDb();
  const [group] = await db
    .insert(groups)
    .values({ name: `Offices ${tag()}` })
    .returning({ id: groups.id });
  groupId = group!.id;
  return async (title: string, held = true): Promise<Office> => {
    const t = tag();
    const name = `${title} ${t}`;
    const [position] = await db
      .insert(positions)
      .values({ groupId: group!.id, name })
      .returning({ id: positions.id });
    if (!held) return { id: position!.id, name, holder: null };
    const member = await makeMember({ lastName: `${title}${t}` });
    await db.insert(positionHolders).values({
      positionId: position!.id,
      memberId: member.id,
      termId: THIS_TERM,
    });
    return { id: position!.id, name, holder: `Pat ${title}${t}` };
  };
}

const select = (page: Page, label: "Treasurer" | "President") =>
  page.getByRole("combobox", { name: new RegExp(`^${label}`) });

const picked = (page: Page, label: "Treasurer" | "President") =>
  select(page, label).locator("option:checked");

const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog")).first();

/** Clicks once it's there, so a missing control fails fast. */
async function press(target: Locator) {
  await expect(target).toBeVisible();
  await click(target);
}

const save = (page: Page) =>
  press(
    page
      .getByRole("button", { name: "Save changes" })
      .filter({ visible: true })
      .first(),
  );

const confirmSave = (page: Page) =>
  press(dialog(page).getByRole("button", { name: "Save changes" }));

const saved = (page: Page) => page.getByText("Saved.", { exact: true }).first();

const EXPLANATION =
  "The Treasurer and the President see every budget, and the President can change who sees each one.";

test("Confirm a chapter already set up chooses its President in Settings, after seeing who starts seeing every budget", async ({
  context,
  page,
}, testInfo) => {
  const office = await offices();
  const treasurer = await office("Purser");
  const chief = await office("Chief");
  restore = await setPositions(treasurer.id, null);
  await signIn(context, SEEDED.admin);

  await page.goto("/settings");
  const group = main(page)
    .getByRole("link", { name: /Treasurer and President/ })
    .filter({ visible: true })
    .first();
  await expect(group).toBeVisible();
  if (isPhone(page)) {
    await expect(group).toContainText(
      `${treasurer.name} · No President chosen`,
    );
  }

  await page.goto(ADDRESS);
  await expect(picked(page, "Treasurer")).toHaveText(treasurer.name);
  await expect(picked(page, "President")).toHaveText("Not chosen");
  await expect(select(page, "President").locator("option").first()).toHaveText(
    "Not chosen",
  );
  for (const text of [
    "The executive board is marked on its group, in Groups and positions.",
    "Whoever holds it this term is who members pay, and sees every budget.",
    "Whoever holds it this term sees every budget and can change who sees each one.",
    "These choices decide who sees every budget and who What I owe tells members to pay. A position keeps any permissions it was given. Change those in Permissions.",
  ]) {
    await expect(main(page)).toContainText(text);
  }
  await expect(
    main(page).getByRole("link", { name: "Permissions", exact: true }),
  ).toHaveAttribute("href", /^\/permissions/);
  await expect(
    main(page).getByRole("link", { name: "Groups and positions" }),
  ).toHaveAttribute("href", "/groups");
  await shot(page, testInfo, "treasurer-and-president");

  await select(page, "President").selectOption(chief.id);
  await save(page);
  const confirm = dialog(page);
  await expect(confirm).toContainText("Change the President?");
  await expect(confirm).toContainText(EXPLANATION);
  await expect(confirm).toContainText(
    `${chief.holder} starts seeing every budget`,
  );
  await expect(confirm).not.toContainText(treasurer.holder!);
  await checkAccessibility(page);
  await shot(page, testInfo, "change-the-president");
  await press(confirm.getByRole("button", { name: "Cancel" }));
  await expect(confirm).toBeHidden();
  expect(await savedPosition("presidentPositionId")).toBeNull();

  await save(page);
  await confirmSave(page);
  await expect(saved(page)).toBeVisible();
  expect(await savedPosition("presidentPositionId")).toBe(chief.id);
  expect(await savedPosition("treasurerPositionId")).toBe(treasurer.id);
  await page.reload();
  await expect(picked(page, "President")).toHaveText(chief.name);

  // Choosing "Not chosen" clears it.
  await select(page, "President").selectOption({ label: "Not chosen" });
  await save(page);
  await expect(dialog(page)).toContainText(
    `${chief.holder} stops seeing every budget`,
  );
  await confirmSave(page);
  await expect.poll(() => savedPosition("presidentPositionId")).toBeNull();
});

test("Confirm changing who sees every budget lists those losing it first, and saves without asking when nobody gains or loses it", async ({
  context,
  page,
}, testInfo) => {
  const office = await offices();
  const treasurer = await office("Purser");
  const chief = await office("Chief");
  const nextTreasurer = await office("Bursar");
  const nextChief = await office("Head");
  const vacant = await office("Vacant", false);
  const alsoVacant = await office("Empty", false);
  restore = await setPositions(treasurer.id, chief.id);
  await signIn(context, SEEDED.admin);
  await page.goto(ADDRESS);
  await expect(select(page, "Treasurer")).toBeVisible();

  await select(page, "Treasurer").selectOption(nextTreasurer.id);
  await save(page);
  await expect(dialog(page)).toContainText("Change the Treasurer?");
  await press(dialog(page).getByRole("button", { name: "Cancel" }));

  await select(page, "President").selectOption(nextChief.id);
  await save(page);
  const confirm = dialog(page);
  await expect(confirm).toContainText("Change the Treasurer and President?");
  const losing = [treasurer, chief].map(
    (o) => `${o.holder} stops seeing every budget`,
  );
  const gaining = [nextTreasurer, nextChief].map(
    (o) => `${o.holder} starts seeing every budget`,
  );
  for (const row of [...losing, ...gaining]) {
    await expect(confirm).toContainText(row);
  }
  const text = (await confirm.textContent())!;
  expect(Math.max(...losing.map((r) => text.indexOf(r)))).toBeLessThan(
    Math.min(...gaining.map((r) => text.indexOf(r))),
  );
  await shot(page, testInfo, "change-both");
  await confirmSave(page);
  await expect(saved(page)).toBeVisible();
  expect(await savedPosition("treasurerPositionId")).toBe(nextTreasurer.id);
  expect(await savedPosition("presidentPositionId")).toBe(nextChief.id);

  // Positions nobody holds, one swapped for another: nothing to ask about. The
  // way back from the first call still restores what the chapter had.
  await setPositions(vacant.id, null);
  await page.goto(ADDRESS);
  await select(page, "Treasurer").selectOption(alsoVacant.id);
  await select(page, "President").selectOption(vacant.id);
  await save(page);
  await expect(saved(page)).toBeVisible();
  await expect(dialog(page)).toBeHidden();
  expect(await savedPosition("treasurerPositionId")).toBe(alsoVacant.id);
  expect(await savedPosition("presidentPositionId")).toBe(vacant.id);
});

test("Confirm with no Treasurer chosen the page and Settings say so, and saving asks for a position", async ({
  context,
  page,
}, testInfo) => {
  const office = await offices();
  const treasurer = await office("Purser", false);
  restore = await setPositions(null, null);
  await signIn(context, SEEDED.admin);

  await page.goto("/settings");
  const group = main(page)
    .getByRole("link", { name: /Treasurer and President/ })
    .filter({ visible: true })
    .first();
  await expect(group).toBeVisible();
  if (isPhone(page)) await expect(group).toContainText("No Treasurer chosen");

  await page.goto(ADDRESS);
  await expect(main(page)).toContainText("No position is the Treasurer.");
  await expect(main(page)).toContainText(
    "Choose one so What I owe tells members who to pay.",
  );
  await expect(picked(page, "Treasurer")).toHaveText("Choose a position");
  await save(page);
  await expect(
    main(page).getByText("Choose a position.", { exact: true }),
  ).toBeVisible();
  await shot(page, testInfo, "no-treasurer-chosen");
  expect(await savedPosition("treasurerPositionId")).toBeNull();

  await select(page, "Treasurer").selectOption(treasurer.id);
  await save(page);
  await expect(saved(page)).toBeVisible();
  expect(await savedPosition("treasurerPositionId")).toBe(treasurer.id);
});

test("Confirm the Treasurer and President group is refused to someone who can't change permissions", async ({
  context,
  page,
}) => {
  for (const email of [SEEDED.plain, SEEDED.treasurer]) {
    await context.clearCookies();
    await signIn(context, email);
    await page.goto(ADDRESS);
    await expect(
      page.getByText(REFUSED_PAGE).first(),
      `${ADDRESS} refuses ${email}`,
    ).toBeVisible();
    await expect(select(page, "President")).toHaveCount(0);
  }
});

test("Confirm once setup is finished, the setup step's Save asks before changing who sees every budget", async ({
  context,
  page,
}, testInfo) => {
  const office = await offices();
  const treasurer = await office("Purser");
  const chief = await office("Chief");
  restore = await setPositions(treasurer.id, null);
  await signIn(context, SEEDED.admin);
  await page.goto("/setup/leaders");
  await expect(select(page, "President")).toBeVisible();

  await select(page, "President").selectOption(chief.id);
  await press(page.getByRole("button", { name: "Save", exact: true }));
  const confirm = dialog(page);
  await expect(confirm).toContainText("Change the President?");
  await expect(confirm).toContainText(EXPLANATION);
  await expect(confirm).toContainText(
    `${chief.holder} starts seeing every budget`,
  );
  await shot(page, testInfo, "setup-change-the-president");
  expect(await savedPosition("presidentPositionId")).toBeNull();
  await confirmSave(page);
  await expect.poll(() => savedPosition("presidentPositionId")).toBe(chief.id);
});

const GENERAL = "/settings/chapter/general";
const NOT_AN_ADDRESS = "Enter an email address, like name@example.com.";

const replyField = (page: Page) =>
  page.getByRole("textbox", { name: /^Address for replies/ });
const NOBODY_READS =
  "Replies go to the account HQ sends from, where nobody may read them.";
const saveGeneral = (page: Page) =>
  press(page.getByRole("button", { name: "Save changes" }));

async function setSetting(name: string, value: string | null) {
  const { $client } = getDb();
  if (value === null) {
    await $client.query("delete from chapter_settings where name = $1", [name]);
    return;
  }
  await $client.query(
    "insert into chapter_settings (name, value) values ($1, $2) on conflict (name) do update set value = excluded.value",
    [name, value],
  );
}

async function savedSetting(name: string) {
  const { rows } = await getDb().$client.query(
    "select value from chapter_settings where name = $1",
    [name],
  );
  return (rows[0] as { value: string } | undefined)?.value ?? null;
}

/** Every audit entry about the address for replies, oldest first. */
async function addressEntries() {
  const { rows } = await getDb().$client.query(
    "select summary from audit_log where summary like '%the address for replies%' order by at",
  );
  return (rows as { summary: string }[]).map((r) => r.summary);
}

/** How many audit entries hold this address anywhere. */
async function entriesHolding(address: string) {
  const { rows } = await getDb().$client.query(
    "select count(*)::int as n from audit_log where audit_log::text like '%' || $1 || '%'",
    [address],
  );
  return (rows[0] as { n: number }).n;
}

/**
 * Runs a test with this address for replies and the servers' sending account,
 * holding the chapter settings to itself, and puts them back after.
 */
async function withAddresses(
  testInfo: TestInfo,
  contact: string | null,
  run: (sending: string) => Promise<void>,
) {
  const letGo = await holdChapterSettings(testInfo, "exclusive");
  try {
    const putBack = await keepGeneralSettings();
    try {
      await setSetting("contactEmail", contact);
      await run(SERVER_ACCOUNTS.sending);
    } finally {
      await putBack();
    }
  } finally {
    await letGo();
  }
}

test("Confirm an admin saves an address for replies after the name, the toast names it and it stays after a reload, clearing it says replies go to the sending account without naming it, and the audit log records both without any address", async ({
  context,
  page,
}, testInfo) => {
  await withAddresses(testInfo, null, async (sending) => {
    const address = `officers-${tag()}@example.org`;
    await signIn(context, SEEDED.admin);
    await page.goto(GENERAL);
    const field = replyField(page);
    await expect(field).toHaveValue("");
    await expect(field).toHaveAttribute(
      "placeholder",
      "officers@yourchapter.org",
    );
    await expect(
      page.getByText(
        "When someone replies to an email from HQ, it goes here. Use one that several officers read, like a Google Group, so it doesn't change with each term.",
      ),
    ).toBeVisible();
    const top = async (field: Locator) => (await field.boundingBox())!.y;
    const fieldTop = await top(field);
    expect(fieldTop).toBeGreaterThan(
      await top(page.getByLabel("App name", { exact: true })),
    );
    expect(fieldTop).toBeLessThan(await top(page.getByLabel("Time zone")));
    await expect(page.getByText(NOBODY_READS)).toBeVisible();
    // HQ's own addresses aren't shown in the app.
    await expect(page.getByText(sending)).toHaveCount(0);
    await shot(page, testInfo, "reply-address-empty");

    await field.fill(address);
    await expect(page.getByText(NOBODY_READS)).toHaveCount(0);
    await saveGeneral(page);
    await expect(
      page.getByText(`Saved. Replies go to ${address}.`, { exact: true }),
    ).toBeVisible();
    await shot(page, testInfo, "reply-address-saved");
    await page.reload();
    await expect(field).toHaveValue(address);
    await expect(page.getByText(NOBODY_READS)).toHaveCount(0);
    const entries = await addressEntries();
    expect(entries.at(-1)).toBe("Changed the address for replies");

    await field.fill("");
    await expect(page.getByText(NOBODY_READS)).toBeVisible();
    await saveGeneral(page);
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await expect(page.getByText(sending)).toHaveCount(0);
    await page.reload();
    await expect(field).toHaveValue("");
    expect(await savedSetting("contactEmail")).toBeNull();
    expect(await addressEntries()).toEqual([
      ...entries,
      "Removed the address for replies",
    ]);
    // An address may be a person's own, so the audit log never holds one.
    expect(await entriesHolding(address)).toBe(0);
    expect(await entriesHolding(sending)).toBe(0);
  });
});

test("Confirm something that isn't an email address shows the error under Address for replies, moves focus to it and saves nothing", async ({
  context,
  page,
}, testInfo) => {
  const kept = `officers-${tag()}@example.org`;
  await withAddresses(testInfo, kept, async () => {
    const entries = await addressEntries();
    await signIn(context, SEEDED.admin);
    await page.goto(GENERAL);
    const field = replyField(page);
    await expect(field).toHaveValue(kept);
    await field.fill("officers at example");
    await saveGeneral(page);
    await expect(page.getByText(NOT_AN_ADDRESS)).toBeVisible();
    await expect(field).toBeFocused();
    await shot(page, testInfo, "reply-address-refused");
    expect(await savedSetting("contactEmail")).toBe(kept);
    expect(await addressEntries()).toEqual(entries);
  });
});

test("Confirm saving General without touching Address for replies says only Saved and adds no audit entry about it", async ({
  context,
  page,
}, testInfo) => {
  const kept = `officers-${tag()}@example.org`;
  await withAddresses(testInfo, kept, async () => {
    const entries = await addressEntries();
    await signIn(context, SEEDED.admin);
    for (const contact of [kept, null]) {
      await setSetting("contactEmail", contact);
      await page.goto(GENERAL);
      await expect(replyField(page)).toHaveValue(contact ?? "");
      await saveGeneral(page);
      await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
      expect(await savedSetting("contactEmail")).toBe(contact);
    }
    expect(await addressEntries()).toEqual(entries);
  });
});

test("Confirm saving General keeps a time zone changed since the page was opened, and stores one chosen on the page", async ({
  context,
  page,
}, testInfo) => {
  const kept = `officers-${tag()}@example.org`;
  await withAddresses(testInfo, kept, async () => {
    await setSetting("timeZone", "America/Chicago");
    // So there is an upcoming event, and changing the zone is asked about.
    await makeAudienceEvent({ title: `Zone kept ${tag()}` });
    await signIn(context, SEEDED.admin);
    await page.goto(GENERAL);
    const zone = page.getByLabel("Time zone");
    await expect(zone).toHaveValue("America/Chicago");

    // Someone else changes it while this page is open.
    await setSetting("timeZone", "America/Denver");
    const name = `Delta ${tag()}`.slice(0, 24).trim();
    await page.getByLabel("App name", { exact: true }).fill(name);
    await saveGeneral(page);
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    expect(await savedSetting("appName")).toBe(name);
    expect(await savedSetting("timeZone")).toBe("America/Denver");

    await page.reload();
    await zone.selectOption("America/New_York");
    await saveGeneral(page);
    await press(dialog(page).getByRole("button", { name: "Change time zone" }));
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    expect(await savedSetting("timeZone")).toBe("America/New_York");
  });
});

/** Minutes past midnight for a time written like "7:00 PM". */
function minutes(time: string) {
  const [, hour, minute, half] = /(\d+):(\d+)\s*([AP])M/.exec(time)!;
  return ((Number(hour) % 12) + (half === "P" ? 12 : 0)) * 60 + Number(minute);
}

test("Confirm choosing another time zone with upcoming events asks first, Cancel saves nothing and keeps the choice, and Change time zone saves it", async ({
  context,
  page,
}, testInfo) => {
  const kept = `officers-${tag()}@example.org`;
  await withAddresses(testInfo, kept, async () => {
    // Pacific to Mountain moves every time an hour later all year, so the
    // example reads the same way whichever event comes first.
    await setSetting("timeZone", "America/Los_Angeles");
    for (const n of [1, 2]) {
      await makeAudienceEvent({ title: `Zone ${n} ${tag()}` });
    }
    await signIn(context, SEEDED.admin);
    await page.goto(GENERAL);
    const zone = page.getByLabel("Time zone");
    await expect(zone).toHaveValue("America/Los_Angeles");

    // Another field saves without a question while the zone is left alone.
    const name = `Echo ${tag()}`.slice(0, 24).trim();
    await page.getByLabel("App name", { exact: true }).fill(name);
    await saveGeneral(page);
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await expect(dialog(page)).toHaveCount(0);
    expect(await savedSetting("appName")).toBe(name);
    await page.reload();

    await zone.selectOption("America/Denver");
    await saveGeneral(page);
    const ask = dialog(page);
    await expect(ask).toContainText("Change the time zone to Mountain time?");
    const sentences =
      /(\d+) upcoming events keep the moment they start, so an? (\d{1,2}:\d{2}\s*[AP]M) event will show as (\d{1,2}:\d{2}\s*[AP]M)(?: the next day)?\.\s*(?:Scheduled (?:announcements|blog posts|announcements and blog posts) also go out at the same moment, so check their times\.\s*)?Reminders and due dates follow the new time instead\./;
    await expect(ask).toContainText(sentences);
    const [, count, from, to] = sentences.exec((await ask.textContent())!)!;
    expect(Number(count)).toBeGreaterThanOrEqual(2);
    expect((minutes(to!) - minutes(from!) + 1440) % 1440).toBe(60);
    await checkAccessibility(page);
    await shot(page, testInfo, "change-the-time-zone");

    await press(ask.getByRole("button", { name: "Cancel" }));
    await expect(ask).toBeHidden();
    await expect(zone).toHaveValue("America/Denver");
    expect(await savedSetting("timeZone")).toBe("America/Los_Angeles");

    await saveGeneral(page);
    await press(dialog(page).getByRole("button", { name: "Change time zone" }));
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await expect(dialog(page)).toBeHidden();
    expect(await savedSetting("timeZone")).toBe("America/Denver");
    await page.reload();
    await expect(zone).toHaveValue("America/Denver");
  });
});

// "You're behind" email days, the second field in General's Requirements group.
const BEHIND_LABEL = /^"You're behind" email/;
const BEHIND_HINT =
  "Members behind on a requirement get one email this many days before the term ends.";
const behindField = (page: Page) =>
  page.getByRole("textbox", { name: BEHIND_LABEL });

test("Confirm General's Requirements group has a \"You're behind\" email field under the radio group, a number starting on 14 with a days suffix and its hint", async ({
  context,
  page,
}, testInfo) => {
  const letGo = await holdChapterSettings(testInfo, "exclusive");
  try {
    const putBack = await keepGeneralSettings();
    try {
      await setSetting("behindEmailDays", null);
      await signIn(context, SEEDED.admin);
      await page.goto(GENERAL);
      const field = behindField(page);
      await expect(field).toBeVisible();
      await expect(field).toHaveValue("14");
      await expect(page.getByText("days", { exact: true })).toBeVisible();
      await expect(page.getByText(BEHIND_HINT)).toBeVisible();

      const width = (await field.boundingBox())!.width;
      expect(Math.round(width)).toBe(136);

      // Same group as the radios, 24px under them.
      const radios = page.getByRole("radiogroup");
      const gap =
        (await field.boundingBox())!.y -
        ((await radios.boundingBox())!.y +
          (await radios.boundingBox())!.height);
      const label = page.getByText(BEHIND_LABEL).first();
      const labelGap =
        (await label.boundingBox())!.y -
        ((await radios.boundingBox())!.y +
          (await radios.boundingBox())!.height);
      expect(labelGap).toBeGreaterThanOrEqual(22);
      expect(labelGap).toBeLessThanOrEqual(26);
      expect(gap).toBeGreaterThan(labelGap);
      await shot(page, testInfo, "behind-email-days-field");
    } finally {
      await putBack();
    }
  } finally {
    await letGo();
  }
});

test("Confirm the behind email's days refuses 0, 61 and a decimal with the form's messages and saves nothing", async ({
  context,
  page,
}, testInfo) => {
  const letGo = await holdChapterSettings(testInfo, "exclusive");
  try {
    const putBack = await keepGeneralSettings();
    try {
      await setSetting("behindEmailDays", null);
      await signIn(context, SEEDED.admin);
      await page.goto(GENERAL);
      const field = behindField(page);
      for (const bad of ["0", "61"]) {
        await field.fill(bad);
        await saveGeneral(page);
        await expect(
          page.getByText("Enter a number of days from 1 to 60, like 7.", {
            exact: true,
          }),
        ).toBeVisible();
      }
      await field.fill("7.5");
      await saveGeneral(page);
      await expect(
        page.getByText("Enter a whole number of days, like 7.", {
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByText("Saved.", { exact: true })).toHaveCount(0);
      expect(await savedSetting("behindEmailDays")).toBeNull();
      await shot(page, testInfo, "behind-email-days-error");
    } finally {
      await putBack();
    }
  } finally {
    await letGo();
  }
});

test("Confirm saving General stores the behind email's days and the field shows it again after a reload", async ({
  context,
  page,
}, testInfo) => {
  const letGo = await holdChapterSettings(testInfo, "exclusive");
  try {
    const putBack = await keepGeneralSettings();
    try {
      await setSetting("behindEmailDays", null);
      await signIn(context, SEEDED.admin);
      await page.goto(GENERAL);
      await behindField(page).fill("7");
      await saveGeneral(page);
      await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
      expect(await savedSetting("behindEmailDays")).toBe("7");
      await page.reload();
      await expect(behindField(page)).toHaveValue("7");
      await shot(page, testInfo, "behind-email-days-saved");
    } finally {
      await putBack();
    }
  } finally {
    await letGo();
  }
});

test("Confirm the line under the behind email's days says when the current term's email goes out by the sweep's own rule, for a day ahead, tomorrow and one already past, and follows the days as they're typed", async ({
  context,
  page,
}, testInfo) => {
  const letGo = await holdChapterSettings(testInfo, "exclusive");
  const { $client } = getDb();
  const current = async () =>
    (
      await $client.query(
        `select id, name, starts_on::text as "startsOn", ends_on::text as "endsOn"
           from terms where is_current`,
      )
    ).rows[0] as { id: string; name: string; startsOn: string; endsOn: string };
  const kept = await current();
  const terms = (
    await $client.query(
      `select id, starts_on::text as "startsOn", ends_on::text as "endsOn" from terms`,
    )
  ).rows as { id: string; startsOn: string; endsOn: string }[];
  try {
    const putBack = await keepGeneralSettings();
    try {
      // Terms may not overlap, so the others go far off while this one moves.
      await $client.query(
        `update terms set starts_on = starts_on + 3000, ends_on = ends_on + 3000 where id <> $1`,
        [kept.id],
      );
      const today = chapterToday((await getChapterSettings(getDb())).timeZone);
      await setSetting("behindEmailDays", "7");
      await signIn(context, SEEDED.admin);

      // Written out by hand, not through behindEmailLine: the term name, the
      // day count and a weekday-and-date made with Intl.
      const day = (n: number) =>
        new Date(
          Date.parse(`${addDays(today, n)}T00:00:00Z`),
        ).toLocaleDateString("en-US", {
          weekday: "short",
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        });
      const cases = [
        {
          ends: addDays(today, 20),
          days: 14,
          text: `${kept.name} ends in 20 days, so this term's email goes out on ${day(6)}.`,
        },
        {
          ends: addDays(today, 30),
          days: 7,
          text: `${kept.name} ends in 30 days, so this term's email goes out on ${day(23)}.`,
        },
        {
          ends: addDays(today, 8),
          days: 7,
          text: `${kept.name} ends in 8 days, so this term's email goes out tomorrow.`,
        },
        {
          ends: addDays(today, 14),
          days: 14,
          text: `${kept.name} ends in 14 days, so this term's email goes out today.`,
        },
        {
          ends: addDays(today, 3),
          days: 14,
          text: `${kept.name} ends in 3 days, so this term's email won't go out.`,
        },
        {
          ends: addDays(today, 1),
          days: 14,
          text: `${kept.name} ends in 1 day, so this term's email won't go out.`,
        },
      ];
      for (const { ends, days, text } of cases) {
        await $client.query("update terms set ends_on = $2 where id = $1", [
          kept.id,
          ends,
        ]);
        await setSetting("behindEmailDays", String(days));
        await page.goto(GENERAL);
        await expect(page.getByText(text, { exact: true })).toBeVisible();
        // The shared helper agrees with the sentence written out above.
        expect(
          behindEmailLine({ name: kept.name, endsOn: ends }, days, today),
        ).toBe(text);
        await shot(page, testInfo, `behind-email-line-${days}-${ends}`);
      }

      // Typing another number of days changes the line before anything is saved.
      await $client.query("update terms set ends_on = $2 where id = $1", [
        kept.id,
        addDays(today, 20),
      ]);
      await setSetting("behindEmailDays", "7");
      await page.goto(GENERAL);
      await behindField(page).fill("14");
      await expect(
        page.getByText(
          `${kept.name} ends in 20 days, so this term's email goes out on ${day(6)}.`,
          { exact: true },
        ),
      ).toBeVisible();
    } finally {
      await putBack();
    }
  } finally {
    for (const t of terms
      .filter((t) => t.id === kept.id)
      .concat(terms.filter((t) => t.id !== kept.id))) {
      await $client.query(
        "update terms set starts_on = $2, ends_on = $3 where id = $1",
        [t.id, t.startsOn, t.endsOn],
      );
    }
    await letGo();
  }
});
