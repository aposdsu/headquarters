import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { seedGroups, seedTerms } from "../../server/db/seed.ts";
import { addDays } from "../../lib/term-dates.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { THIS_TERM, main, makeMember, tag } from "./roster-helpers";
import {
  SEEDED,
  click,
  needsDatabase,
  requireLocalDatabase,
  shot,
} from "./shell-helpers";

// What Assign positions asks before taking people off, when a position has
// already been handed over to next term's holders, and between terms.
//
// SHARED STATE: each test makes its own positions, two of them in the seeded
// executive board, and removes them and its hand-overs afterwards. One moves
// the current term's first day, on a database on this computer only, and puts
// it back. So this file runs apart from all other specs.

needsDatabase();

let positions: string[] = [];
let groups: string[] = [];
let tasks: string[] = [];
/** The current term's first day as it was before a test moved it. */
let movedFirstDay: string | undefined;

test.afterEach(async () => {
  if (!process.env.DATABASE_URL) return;
  const { $client } = getDb();
  if (movedFirstDay) {
    await $client.query("update terms set starts_on = $2 where id = $1", [
      seedTerms.fall2026.id,
      movedFirstDay,
    ]);
    movedFirstDay = undefined;
  }
  // A hand-over goes with its task.
  await $client.query("delete from tasks where id = any($1)", [tasks]);
  await $client.query(
    "delete from position_holders where position_id = any($1)",
    [positions],
  );
  await $client.query("delete from positions where id = any($1)", [positions]);
  await $client.query("delete from groups where id = any($1)", [groups]);
  positions = [];
  groups = [];
  tasks = [];
});

async function insert(sql: string, values: unknown[]) {
  const { rows } = await getDb().$client.query(`${sql} returning id`, values);
  const { id } = (rows as { id: string }[])[0]!;
  return id;
}

async function position(groupId: string, name: string) {
  const id = await insert(
    "insert into positions (group_id, name) values ($1, $2)",
    [groupId, name],
  );
  positions.push(id);
  return id;
}

async function group(name: string) {
  const id = await insert("insert into groups (name) values ($1)", [name]);
  groups.push(id);
  return id;
}

async function hold(
  positionId: string,
  memberId: string,
  termId: string = THIS_TERM,
) {
  await getDb().$client.query(
    "insert into position_holders (position_id, member_id, term_id) values ($1, $2, $3)",
    [positionId, memberId, termId],
  );
}

/** Marks a position's hand-over from this term to next term finished. */
async function handedOver(positionId: string) {
  const task = await insert(
    "insert into tasks (title, term_id, due_on, how) values ('Hand-over', $1, $2, 'transition')",
    [seedTerms.spring2027.id, seedTerms.spring2027.startsOn],
  );
  tasks.push(task);
  await getDb().$client.query(
    `insert into position_transitions
       (position_id, from_term_id, to_term_id, task_id, completed_at)
       values ($1, $2, $3, $4, now())`,
    [positionId, THIS_TERM, seedTerms.spring2027.id, task],
  );
}

const person = (lastName: string) => makeMember({ lastName, signIn: true });

const question = (page: Page) =>
  page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .filter({ hasText: "Save positions?" });

const takeOff = (page: Page, lastName: string) =>
  click(main(page).getByRole("button", { name: `Remove Pat ${lastName}` }));

async function save(page: Page) {
  await click(page.getByRole("button", { name: "Save positions" }));
  await expect(question(page)).toBeVisible();
  return question(page);
}

const row = (page: Page, lastName: string, from: string) =>
  question(page)
    .getByRole("listitem")
    .filter({ hasText: `Pat ${lastName} comes off ${from}` });

const GONE = "Their profile no longer shows they held it in Fall 2026.";
const LOSES_NOW = "They lose what the position gives them now";

test("Confirm taking someone off a position already handed over says only what their profile no longer shows, and each position not handed over says what is lost now", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [envoyName, porterName] = [`Envoy ${t}`, `Porter ${t}`];
  const envoy = await position(seedGroups.executiveBoard.id, envoyName);
  const porter = await position(await group(`Handed ${t}`), porterName);
  const officer = await person(`Of${t}`);
  const plain = await person(`Pl${t}`);
  await hold(envoy, officer.id);
  await hold(porter, plain.id);
  await handedOver(envoy);

  await signIn(context, SEEDED.admin);
  await page.goto("/groups/assign");
  await takeOff(page, officer.lastName);
  const confirm = await save(page);
  await expect(confirm).toContainText(GONE);
  await expect(confirm).not.toContainText(LOSES_NOW);
  await expect(confirm).not.toContainText("Loses what");
  await expect(confirm).not.toContainText("Stops being an officer");
  await expect(row(page, officer.lastName, envoyName)).toBeVisible();
  await shot(page, testInfo, "save-positions-question-handed-over");
  await click(confirm.getByRole("button", { name: "Cancel" }));
  await expect(confirm).toBeHidden();

  await takeOff(page, plain.lastName);
  await save(page);
  await expect(confirm).toContainText(GONE);
  await expect(confirm).not.toContainText(LOSES_NOW);
  await expect(confirm).not.toContainText("Stops being an officer");
  await expect(row(page, plain.lastName, porterName)).toContainText(
    `Loses what ${porterName} gives them now`,
  );
  await expect(row(page, officer.lastName, envoyName)).toBeVisible();
  await expect(row(page, officer.lastName, envoyName)).not.toContainText(
    "Loses what",
  );
  await shot(page, testInfo, "save-positions-question-some-handed-over");
});

test("Confirm next term's holder of a finished hand-over counts as an officer now, so coming off another position doesn't stop them being one", async ({
  context,
  page,
}) => {
  const t = tag();
  const [envoyName, heraldName] = [`Envoy ${t}`, `Herald ${t}`];
  const envoy = await position(seedGroups.executiveBoard.id, envoyName);
  const herald = await position(seedGroups.executiveBoard.id, heraldName);
  const heir = await person(`Hr${t}`);
  await hold(herald, heir.id);
  await hold(envoy, heir.id, seedTerms.spring2027.id);
  await handedOver(envoy);

  await signIn(context, SEEDED.admin);
  await page.goto("/groups/assign");
  await takeOff(page, heir.lastName);
  const confirm = await save(page);
  await expect(confirm).toContainText(LOSES_NOW);
  await expect(row(page, heir.lastName, heraldName)).toBeVisible();
  await expect(confirm).not.toContainText("Stops being an officer");
});

test("Confirm between terms, taking an officer off says only what their profile no longer shows", async ({
  context,
  page,
}, testInfo) => {
  requireLocalDatabase();
  const { $client } = getDb();
  const t = tag();
  const envoyName = `Envoy ${t}`;
  const envoy = await position(seedGroups.executiveBoard.id, envoyName);
  const officer = await person(`Bt${t}`);
  await hold(envoy, officer.id);

  // The current term's first day a few days ahead, so no term includes today.
  const { timeZone } = await getChapterSettings(getDb());
  const { rows } = await $client.query(
    "select starts_on::text as day from terms where id = $1",
    [seedTerms.fall2026.id],
  );
  movedFirstDay = (rows as { day: string }[])[0]!.day;
  await $client.query("update terms set starts_on = $2 where id = $1", [
    seedTerms.fall2026.id,
    addDays(chapterToday(timeZone), 3),
  ]);

  await signIn(context, SEEDED.admin);
  await page.goto(`/groups/assign?term=${THIS_TERM}`);
  await takeOff(page, officer.lastName);
  const confirm = await save(page);
  await expect(confirm).toContainText(GONE);
  await expect(confirm).not.toContainText(LOSES_NOW);
  await expect(confirm).not.toContainText("Stops being an officer");
  await shot(page, testInfo, "save-positions-question-between-terms");
});
