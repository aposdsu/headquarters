// Helpers for the Feature switches page spec. Not a test file.
//
// The switch rows are one set for the whole database, so every test that reads
// or changes them on screen takes one lock, and puts the rows back before it
// lets go. The e2e servers force every switch on, so changing a row never
// hides another test's pages.
import { randomUUID } from "node:crypto";
import type { BrowserContext, Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import pg from "pg";
import { getDb } from "../../server/db/index.ts";
import {
  featureSwitchAudience,
  featureSwitches,
  positionHolders,
  positions,
  TESTERS_GROUP_ID,
  terms,
} from "../../server/db/schema.ts";
import { FEATURES } from "../../server/features/list.ts";
import { signIn } from "../support/auth";
import { expect, test as base } from "../support/test";
import { makeMember, tag } from "./roster-helpers";
import { click, isPhone } from "./shell-helpers";

const SWITCH_LOCK = 40_000_140;
// Shared with the other specs that add admins: some expect the seeded admin to
// be the only one.
const ADMINS_LOCK = 40_000_078;

async function takeLock(key: number) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query("select pg_advisory_lock($1)", [key]);
  return { release: () => client.end() };
}

const query = (sql: string, params: unknown[] = []) =>
  getDb().$client.query(sql, params);

let adminsLock: Awaited<ReturnType<typeof takeLock>> | null = null;
let madeAdmins: string[] = [];
let madePositions: string[] = [];
let madeTerms: string[] = [];

async function tidyUp() {
  const db = getDb();
  if (madePositions.length) {
    await db
      .delete(positionHolders)
      .where(inArray(positionHolders.positionId, madePositions));
    await db
      .delete(featureSwitchAudience)
      .where(inArray(featureSwitchAudience.positionId, madePositions));
    await db.delete(positions).where(inArray(positions.id, madePositions));
    madePositions = [];
  }
  if (madeTerms.length) {
    await db.delete(terms).where(inArray(terms.id, madeTerms));
    madeTerms = [];
  }
  if (!adminsLock) return;
  for (const id of madeAdmins) {
    await query("delete from system_grants where member_id = $1", [id]);
    await query("delete from admins where member_id = $1", [id]);
  }
  madeAdmins = [];
  await adminsLock.release();
  adminsLock = null;
}

export const test = base.extend<{ switches: void }>({
  switches: [
    async ({}, use) => {
      if (!process.env.DATABASE_URL) {
        if (process.env.CI) throw new Error("CI must set DATABASE_URL");
        base.skip(true, "Needs DATABASE_URL (a seeded Postgres).");
      }
      const lock = await takeLock(SWITCH_LOCK);
      const db = getDb();
      try {
        const rows = await db.select().from(featureSwitches);
        const audience = await db.select().from(featureSwitchAudience);
        try {
          await use();
        } finally {
          await tidyUp();
          await db.delete(featureSwitches);
          if (rows.length) await db.insert(featureSwitches).values(rows);
          if (audience.length)
            await db.insert(featureSwitchAudience).values(audience);
        }
      } finally {
        await lock.release();
      }
    },
    { auto: true, timeout: 600_000 },
  ],
});

/** Puts a switch in a state, as if it last changed `daysAgo` days ago. */
export async function setSwitch(
  name: string,
  state: "off" | "some" | "everyone",
  opts: {
    daysAgo?: number;
    by?: string;
    groupId?: string;
    memberId?: string;
  } = {},
) {
  const db = getDb();
  await db.delete(featureSwitches).where(eq(featureSwitches.name, name));
  await db.insert(featureSwitches).values({
    name,
    state,
    changedAt: new Date(Date.now() - (opts.daysAgo ?? 1) * 86_400_000),
    changedByMemberId: opts.by ?? null,
  });
  for (const target of [
    opts.groupId && { groupId: opts.groupId },
    opts.memberId && { memberId: opts.memberId },
  ]) {
    if (target)
      await db
        .insert(featureSwitchAudience)
        .values({ switchName: name, ...target });
  }
}

/** A switch with no row: never changed. */
export const clearSwitch = (name: string) =>
  getDb().delete(featureSwitches).where(eq(featureSwitches.name, name));

export async function storedState(name: string) {
  const [row] = await getDb()
    .select()
    .from(featureSwitches)
    .where(eq(featureSwitches.name, name));
  return row?.state;
}

/** A new admin, or a plain member, with a sign-in. */
export async function newPerson(opts: { admin?: boolean } = {}) {
  const m = await makeMember({ lastName: `Switch${tag()}`, signIn: true });
  if (opts.admin) {
    adminsLock ??= await takeLock(ADMINS_LOCK);
    madeAdmins.push(m.id);
    await query("insert into admins (member_id) values ($1)", [m.id]);
  }
  return { ...m, name: `Pat ${m.lastName}` };
}

/** Signs in a new admin the system admin gave "Change feature switches". */
export async function signInSwitchAdmin(context: BrowserContext) {
  const m = await newPerson({ admin: true });
  await query(
    "insert into system_grants (member_id, permission) values ($1, 'change-feature-switches')",
    [m.id],
  );
  await signIn(context, m.email);
  return m;
}

export const dropSwitchGrant = (memberId: string) =>
  query(
    "delete from system_grants where member_id = $1 and permission = 'change-feature-switches'",
    [memberId],
  );

/** A new position in a group, held today by a new member. */
export async function makeHolder(groupId: string, title: string) {
  const db = getDb();
  let [term] = (
    await query(
      "select id from terms where starts_on <= current_date and ends_on >= current_date limit 1",
    )
  ).rows as { id: string }[];
  if (!term) {
    // Between the seeded terms nobody holds anything, so make one covering today.
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    [term] = await db
      .insert(terms)
      .values({
        name: `Break ${randomUUID().slice(0, 8)}`,
        startsOn: day(-1),
        endsOn: day(1),
        isCurrent: false,
      })
      .returning({ id: terms.id });
    madeTerms.push(term!.id);
  }
  const member = await newPerson();
  const [position] = await db
    .insert(positions)
    .values({ groupId, name: title })
    .returning({ id: positions.id });
  madePositions.push(position!.id);
  await db.insert(positionHolders).values({
    positionId: position!.id,
    memberId: member.id,
    termId: term!.id,
  });
  return member;
}

/** A box on a page, found by its title. */
export const box = (page: Page, title: string) =>
  page.locator("section").filter({
    has: page.getByRole("heading", { name: title, exact: true }),
  });

/** Types in a picker, chooses the result and closes the picker. */
export async function pick(
  page: Page,
  field: ReturnType<Page["getByRole"]>,
  typed: string,
  option: RegExp,
) {
  await click(field);
  await page.keyboard.type(typed);
  await click(page.getByRole("option", { name: option }).first());
  const done = page.getByRole("button", { name: "Done" });
  if (isPhone(page) && (await done.isVisible())) await click(done);
  else await page.keyboard.press("Escape");
}

export const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog"));

export const radio = (page: Page, name: "Off" | "Some people" | "Everyone") =>
  page.getByRole("radio", { name: new RegExp(`^${name}`) });

export const save = (page: Page) =>
  click(page.getByRole("button", { name: "Save changes" }));

/** The page is there for this visitor, with its heading. */
export async function expectSwitchPage(page: Page, label: string) {
  await expect(
    page.getByRole("heading", { level: 1, name: label }),
  ).toBeVisible();
}

/** A real not found, and nothing of the page. */
export async function expectRefused(page: Page, path: string) {
  const res = await page.goto(path);
  expect(res?.status(), `${path} is refused`).toBe(404);
}

// ---- The one-page list --------------------------------------------------

type State = "off" | "some" | "everyone";

/** Puts every switch in a state of the test's choosing, "some" for the Testers. */
export async function seedStates(
  stateOf: (name: string, index: number) => State,
) {
  const db = getDb();
  await db.delete(featureSwitchAudience);
  await db.delete(featureSwitches);
  const at = new Date(Date.now() - 86_400_000);
  const rows = FEATURES.map((f, i) => ({
    name: f.name,
    state: stateOf(f.name, i),
    changedAt: at,
  }));
  await db.insert(featureSwitches).values(rows);
  const some = rows.filter((r) => r.state === "some");
  if (some.length)
    await db
      .insert(featureSwitchAudience)
      .values(
        some.map((r) => ({ switchName: r.name, groupId: TESTERS_GROUP_ID })),
      );
}

export const labelOf = (name: string) =>
  FEATURES.find((f) => f.name === name)!.label;

/** The checkbox in a feature's row. */
export const selectBox = (page: Page, label: string) =>
  page.getByRole("checkbox", { name: `Select ${label}`, exact: true });

/** A feature's row in the list, found from its checkbox. */
export const rowOf = (page: Page, label: string) =>
  selectBox(page, label)
    .locator(
      "xpath=ancestor::li[1] | ancestor::tr[1] | ancestor::*[@role='row'][1] | ancestor::*[@role='listitem'][1]",
    )
    .last();

/** Presses a feature: its column on a computer, its own page on a phone. */
export const openFeature = (page: Page, label: string) =>
  click(rowOf(page, label).getByText(label, { exact: true }).first());

/** The page's one polite live region. */
export const announcements = (page: Page) =>
  page.getByRole("main").locator('[aria-live="polite"]');

/** The bulk bar's "N selected", not the page's own live region saying it too. */
export const selectedCount = (page: Page, words: string | RegExp) =>
  page.getByText(words).and(page.locator(":not([aria-live])"));

export const bulkBar = (page: Page) =>
  page
    .getByRole("button", { name: "Turn on for everyone" })
    .locator("xpath=..");

/** Ticks the features and presses a button of the bulk bar. */
export async function bulk(
  page: Page,
  labels: string[],
  button: "Turn on for everyone" | "Turn off",
) {
  for (const label of labels) await click(selectBox(page, label));
  await click(page.getByRole("button", { name: button, exact: true }));
}

/** The Save button of the column (desktop) or the bar (phones and tablets). */
export const saveButton = (page: Page) =>
  page.getByRole("button", { name: /^Save (\d+ changes|change)$/ });

/** Presses Save and returns the question. */
export async function askToSave(page: Page) {
  await click(saveButton(page));
  const ask = dialog(page);
  await expect(
    ask.getByRole("heading", {
      name: /^Save (these \d+ changes|this change)\?$/,
    }),
  ).toBeVisible();
  return ask;
}

/** Confirms the question and waits for it to close. */
export async function confirmSave(page: Page) {
  const ask = dialog(page);
  await click(ask.getByRole("button", { name: /^Save (\d+ changes|change)$/ }));
  await expect(ask).toBeHidden();
}

/** How many entries the audit log holds for a switch. */
export async function auditCount(name: string) {
  const { rows } = await getDb().$client.query(
    "select count(*)::int as n from audit_log where record_type = 'feature-switch' and record_id = $1",
    [name],
  );
  return (rows[0] as { n: number }).n;
}

/** Removes a feature's history, as if it had never been changed. */
export const clearAudit = (name: string) =>
  getDb().$client.query(
    "delete from audit_log where record_type = 'feature-switch' and record_id = $1",
    [name],
  );

/** Whether leaving now would be stopped by the browser's own question. */
export const browserWouldAsk = (page: Page) =>
  page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
