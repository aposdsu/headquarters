import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { seedGroups, seedTerms } from "../../server/db/seed.ts";
import { addDays } from "../../lib/term-dates.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { LAST_TERM, THIS_TERM, main, makeMember, tag } from "./roster-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";

// What Assign positions asks before taking people off, when a position has
// already been handed over to next term's holders, in a past term, between
// terms, and in a current term still to start. A position's page too, for next
// term's holder of a handed-over position in a break.
//
// SHARED STATE: each test makes its own positions, two of them in the seeded
// executive board, and removes them and its hand-overs afterwards. Some move
// the current term's first or last day and put it back. So this file runs apart
// from all other specs.

needsDatabase();

let positions: string[] = [];
let groups: string[] = [];
let tasks: string[] = [];
/** The current term's days as they were before a test moved one. */
let movedDays: { startsOn: string; endsOn: string } | undefined;

test.afterEach(async () => {
  if (!process.env.DATABASE_URL) return;
  const { $client } = getDb();
  if (movedDays) {
    await $client.query(
      "update terms set starts_on = $2, ends_on = $3 where id = $1",
      [seedTerms.fall2026.id, movedDays.startsOn, movedDays.endsOn],
    );
    movedDays = undefined;
  }
  // A hand-over goes with its task.
  await $client.query("delete from tasks where id = any($1)", [tasks]);
  await $client.query(
    "delete from position_holders where position_id = any($1)",
    [positions],
  );
  // Saving a removal during the term keeps that they held it, and that record
  // has to go before its position can.
  await $client.query(
    "delete from ended_position_holdings where position_id = any($1)",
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

async function holders(positionId: string) {
  const { rows } = await getDb().$client.query(
    "select 1 from position_holders where position_id = $1",
    [positionId],
  );
  return rows.length;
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

/** Moves the current term's first or last day to so many days from today. */
async function moveDay(column: "starts_on" | "ends_on", fromToday: number) {
  const { $client } = getDb();
  const { timeZone } = await getChapterSettings(getDb());
  const { rows } = await $client.query(
    `select starts_on::text as "startsOn", ends_on::text as "endsOn"
       from terms where id = $1`,
    [seedTerms.fall2026.id],
  );
  movedDays = (rows as NonNullable<typeof movedDays>[])[0]!;
  await $client.query(`update terms set ${column} = $2 where id = $1`, [
    seedTerms.fall2026.id,
    addDays(chapterToday(timeZone), fromToday),
  ]);
}

const GONE = "Their profile no longer shows they held it in Fall 2026.";
// While the term runs HQ keeps that they held it.
const STILL =
  "Their profile still shows they held it in Fall 2026, with the dates, unless they were added by mistake.";
const UNCHANGED = "What they can do now doesn't change.";
const LOSES_NOW = "They lose what the position gives them now";
const NOT_BACK = "This term's holders don't get it back.";

test("Confirm taking someone off a position already handed over says only what their profile still shows, and each position not handed over says what is lost now", async ({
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
  await expect(confirm).toContainText(`${STILL} ${UNCHANGED}`);
  await expect(confirm).not.toContainText(LOSES_NOW);
  await expect(confirm).not.toContainText("Loses what");
  await expect(confirm).not.toContainText("Stops being an officer");
  await expect(row(page, officer.lastName, envoyName)).toBeVisible();
  await shot(page, testInfo, "save-positions-question-handed-over");
  await click(confirm.getByRole("button", { name: "Cancel" }));
  await expect(confirm).toBeHidden();

  await takeOff(page, plain.lastName);
  await save(page);
  await expect(confirm).toContainText(STILL);
  await expect(confirm).not.toContainText(UNCHANGED);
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

test("Confirm taking next term's holder off a finished hand-over while this term runs asks, saying what they lose now", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [envoyName, heraldName] = [`Envoy ${t}`, `Herald ${t}`];
  const envoy = await position(seedGroups.executiveBoard.id, envoyName);
  const herald = await position(seedGroups.executiveBoard.id, heraldName);
  const fresh = await person(`Fr${t}`);
  const sitting = await person(`Si${t}`);
  await hold(envoy, fresh.id, seedTerms.spring2027.id);
  await hold(envoy, sitting.id, seedTerms.spring2027.id);
  await hold(herald, sitting.id);
  await handedOver(envoy);

  await signIn(context, SEEDED.admin);
  await page.goto(`/groups/assign?term=${seedTerms.spring2027.id}`);
  await takeOff(page, fresh.lastName);
  await takeOff(page, sitting.lastName);
  const confirm = await save(page);
  await expect(confirm).toContainText(
    `${LOSES_NOW}, and won't hold it in Spring 2027. ${NOT_BACK}`,
  );
  await expect(row(page, fresh.lastName, envoyName)).toContainText(
    "Stops being an officer",
  );
  // Still an officer through the position they hold this term.
  await expect(row(page, sitting.lastName, envoyName)).toBeVisible();
  await expect(row(page, sitting.lastName, envoyName)).not.toContainText(
    "Stops being an officer",
  );
  await shot(page, testInfo, "save-positions-question-next-term");
  await click(confirm.getByRole("button", { name: "Save positions" }));
  await expect(page.getByText("Saved.")).toBeVisible();
  expect(await holders(envoy)).toBe(0);
});

test("Confirm while this term runs, a position's page says what removing each holder does after a finished hand-over", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const envoyName = `Envoy ${t}`;
  const envoy = await position(seedGroups.executiveBoard.id, envoyName);
  const heir = await person(`Hi${t}`);
  const sitting = await person(`Ho${t}`);
  await hold(envoy, heir.id, seedTerms.spring2027.id);
  await hold(envoy, sitting.id);
  await handedOver(envoy);

  await signIn(context, SEEDED.admin);
  await page.goto(`/groups/${seedGroups.executiveBoard.id}/positions/${envoy}`);
  const asks = async (lastName: string, description: string) => {
    const name = `Pat ${lastName}`;
    await click(page.getByRole("button", { name: `Remove ${name}` }));
    const confirm = page
      .getByRole("dialog")
      .or(page.getByRole("alertdialog"))
      .first();
    await expect(
      confirm.getByText(`Remove ${name} from ${envoyName}?`),
    ).toBeVisible();
    await expect(confirm.getByText(description)).toBeVisible();
    await shot(page, testInfo, `remove-handed-over-${lastName.slice(0, 2)}`);
    await click(confirm.getByRole("button", { name: "Cancel" }));
    await expect(confirm).toBeHidden();
  };

  await asks(
    heir.lastName,
    `They lose what ${envoyName} gives them now, and won't hold it in Spring 2027. ${NOT_BACK}`,
  );
  await asks(
    sitting.lastName,
    `They've handed it over, so nothing changes now. ${STILL}`,
  );
  expect(await holders(envoy)).toBe(2);
});

test("Confirm in a break, removing next term's holder on the position's page after a finished hand-over says nothing changes this term", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const envoyName = `Envoy ${t}`;
  const envoy = await position(seedGroups.executiveBoard.id, envoyName);
  const heir = await person(`Br${t}`);
  await hold(envoy, heir.id, seedTerms.spring2027.id);
  await handedOver(envoy);
  await moveDay("ends_on", -1);

  await signIn(context, SEEDED.admin);
  await page.goto(`/groups/${seedGroups.executiveBoard.id}/positions/${envoy}`);
  const name = `Pat ${heir.lastName}`;
  await click(page.getByRole("button", { name: `Remove ${name}` }));
  const confirm = page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .first();
  await expect(
    confirm.getByText(`Remove ${name} from ${envoyName}?`),
  ).toBeVisible();
  await expect(
    confirm.getByText(
      `They won't hold ${envoyName} in Spring 2027. Nothing changes this term.`,
    ),
  ).toBeVisible();
  await expect(confirm).not.toContainText("They lose what");
  await shot(page, testInfo, "remove-next-holder-in-a-break");
});

test("Confirm the question names someone who has left the chapter, or has no HQ account, like anyone else", async ({
  context,
  page,
}) => {
  const t = tag();
  const envoyName = `Envoy ${t}`;
  const envoy = await position(seedGroups.executiveBoard.id, envoyName);
  const gone = await person(`Lf${t}`);
  const noAccount = await makeMember({ lastName: `Na${t}` });
  await hold(envoy, gone.id, LAST_TERM);
  await hold(envoy, noAccount.id, LAST_TERM);
  await getDb().$client.query(
    "update members set removed_at = now() where id = $1",
    [gone.id],
  );

  await signIn(context, SEEDED.admin);
  await page.goto(`/groups/assign?term=${LAST_TERM}`);
  await takeOff(page, gone.lastName);
  await takeOff(page, noAccount.lastName);
  const confirm = await save(page);
  await expect(row(page, gone.lastName, envoyName)).toBeVisible();
  await expect(row(page, noAccount.lastName, envoyName)).toBeVisible();
  await expect(confirm).not.toContainText("Someone who has left the chapter");
});

test("Confirm taking someone off a past term asks, saying only what their profile no longer shows", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const envoyName = `Envoy ${t}`;
  const envoy = await position(seedGroups.executiveBoard.id, envoyName);
  const officer = await person(`Pt${t}`);
  await hold(envoy, officer.id, LAST_TERM);

  await signIn(context, SEEDED.admin);
  await page.goto(`/groups/assign?term=${LAST_TERM}`);
  await takeOff(page, officer.lastName);
  const confirm = await save(page);
  await expect(confirm).toContainText(
    `Their profile no longer shows they held it in Spring 2026. ${UNCHANGED}`,
  );
  await expect(confirm).not.toContainText(LOSES_NOW);
  await expect(confirm).not.toContainText("Stops being an officer");
  await shot(page, testInfo, "save-positions-question-past-term");

  await click(confirm.getByRole("button", { name: "Save positions" }));
  await expect(page.getByText("Saved.")).toBeVisible();
  expect(await holders(envoy)).toBe(0);
});

test("Confirm between terms, taking an officer off asks, saying only what their profile no longer shows", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const envoy = await position(seedGroups.executiveBoard.id, `Envoy ${t}`);
  const officer = await person(`Bt${t}`);
  await hold(envoy, officer.id);
  // The current term ended yesterday and next term hasn't started.
  await moveDay("ends_on", -1);

  await signIn(context, SEEDED.admin);
  await page.goto(`/groups/assign?term=${THIS_TERM}`);
  await takeOff(page, officer.lastName);
  const confirm = await save(page);
  await expect(confirm).toContainText(`${GONE} ${UNCHANGED}`);
  await expect(confirm).not.toContainText(LOSES_NOW);
  await expect(confirm).not.toContainText("Stops being an officer");
  await shot(page, testInfo, "save-positions-question-between-terms");
});

test("Confirm a term that hasn't started saves without asking, even when it's marked current", async ({
  context,
  page,
}) => {
  const t = tag();
  const envoy = await position(seedGroups.executiveBoard.id, `Envoy ${t}`);
  const officer = await person(`Ns${t}`);
  await hold(envoy, officer.id);
  await moveDay("starts_on", 3);

  await signIn(context, SEEDED.admin);
  await page.goto(`/groups/assign?term=${THIS_TERM}`);
  await takeOff(page, officer.lastName);
  await click(page.getByRole("button", { name: "Save positions" }));
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(question(page)).toHaveCount(0);
  expect(await holders(envoy)).toBe(0);
});

// Its own records are marked deleted and not removed, since a group keeps
// pointing at the position that led it.
test("Confirm choosing another executive board on the setup checklist names the groups that will have no leader before it saves", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const client = getDb().$client;
  const made = { groups: [] as string[], positions: [] as string[] };
  const newGroup = async (name: string) => {
    const id = await insert("insert into groups (name) values ($1)", [name]);
    made.groups.push(id);
    return id;
  };
  const newPosition = async (groupId: string, name: string) => {
    const id = await insert(
      "insert into positions (group_id, name) values ($1, $2)",
      [groupId, name],
    );
    made.positions.push(id);
    return id;
  };
  // Put back afterwards, in case the choice saves.
  const { rows: settings } = await client.query(
    "select name, value from chapter_settings",
  );
  try {
    const vpName = `Service Vice President ${t}`;
    const vp = await newPosition(seedGroups.executiveBoard.id, vpName);
    const committeeName = `Outreach Committee ${t}`;
    const committee = await newGroup(committeeName);
    const candidateName = `Candidate Council ${t}`;
    const candidate = await newGroup(candidateName);
    await newPosition(candidate, `Speaker ${t}`);
    await signIn(context, SEEDED.admin);

    await page.goto(`/groups/${committee}`);
    await click(page.getByRole("button", { name: "Edit group" }).first());
    await page.getByLabel("Led by").selectOption({ label: vpName });
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect(page.getByText("Saved.").first()).toBeVisible();
    const leader = await person(`Ld${t}`);
    await hold(vp, leader.id);

    await page.goto("/setup/leaders");
    await page
      .getByRole("combobox", { name: /Executive board/ })
      .selectOption(candidate);
    await page
      .getByRole("combobox", { name: /^Treasurer/ })
      .selectOption({ label: `Speaker ${t}` });
    await click(page.getByRole("button", { name: /^Save/ }));

    const confirm = page
      .getByRole("dialog")
      .or(page.getByRole("alertdialog"))
      .filter({ hasText: "will have no leader" });
    await expect(confirm).toBeVisible();
    await click(confirm.getByText(/will have no leader/));
    await expect(confirm).toContainText(
      `${committeeName}, led by ${vpName}: Pat ${leader.lastName}`,
    );
    await shot(page, testInfo, "setup-new-board-names-groups");
    await click(confirm.getByRole("button", { name: "Cancel" }));
    await expect(confirm).toBeHidden();
    const { rows } = await client.query(
      "select id from groups where is_executive_board",
    );
    expect(rows).toEqual([{ id: seedGroups.executiveBoard.id }]);
  } finally {
    await client.query(
      "update groups set is_executive_board = false where is_executive_board",
    );
    await client.query(
      "update groups set is_executive_board = true where id = $1",
      [seedGroups.executiveBoard.id],
    );
    await client.query(
      "delete from chapter_settings where not (name = any($1))",
      [settings.map((s: { name: string }) => s.name)],
    );
    for (const s of settings as { name: string; value: string }[]) {
      await client.query(
        "update chapter_settings set value = $2 where name = $1",
        [s.name, s.value],
      );
    }
    await client.query(
      "update positions set deleted_at = now() where id = any($1)",
      [made.positions],
    );
    await client.query(
      "update groups set deleted_at = now() where id = any($1)",
      [made.groups],
    );
  }
});
