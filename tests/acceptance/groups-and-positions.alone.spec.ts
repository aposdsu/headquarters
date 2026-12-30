// What Groups and positions does that needs the chapter's own records changed:
// a hand-over finished early, a current term that hasn't started, no executive
// board, and a long history of past terms. Terms and the executive board are
// read by every screen, so these run apart from all other specs.
import { addDays } from "../../lib/term-dates.ts";
import { getDb } from "../../server/db/index.ts";
import { seedGroups, seedTerms } from "../../server/db/seed.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { THIS_TERM, tag } from "./roster-helpers";
import { SEEDED, click, control, needsDatabase, shot } from "./shell-helpers";
import {
  box,
  dialog,
  hold,
  holderIds,
  newGroup,
  newPosition,
  openPosition,
  person,
  query,
  removeButton,
  sweep,
} from "./groups-page-helpers";

needsDatabase();

const BOARD = seedGroups.executiveBoard;
const NEXT_TERM = seedTerms.spring2027.id;

let t = "";
/** The current term's days as they were before a test moved one. */
let moved: { s: string; e: string } | undefined;
test.beforeEach(() => {
  t = tag();
});
test.afterEach(async () => {
  if (!process.env.DATABASE_URL) return;
  if (moved) {
    await query("update terms set starts_on = $2, ends_on = $3 where id = $1", [
      THIS_TERM,
      moved.s,
      moved.e,
    ]);
    moved = undefined;
  }
  await query("update groups set is_executive_board = true where id = $1", [
    BOARD.id,
  ]);
  await sweep(t);
  await query("delete from terms where name like $1", [`%${t}%`]);
});

async function handedOver(positionId: string) {
  const [task] = await query<{ id: string }>(
    "insert into tasks (title, term_id, due_on, how) values ('Hand-over', $1, $2, 'transition') returning id",
    [NEXT_TERM, seedTerms.spring2027.startsOn],
  );
  await query(
    `insert into position_transitions
       (position_id, from_term_id, to_term_id, task_id, completed_at)
       values ($1, $2, $3, $4, now())`,
    [positionId, THIS_TERM, NEXT_TERM, task!.id],
  );
}

test("Confirm after a finished hand-over, removing this term's holder says it was handed over, and removing next term's holder asks too", async ({
  context,
  page,
}, testInfo) => {
  const name = `Envoy ${t}`;
  const id = await newPosition(BOARD.id, name);
  const [sitting, heir] = [await person(`Si${t}`), await person(`Hr${t}`)];
  await hold(id, sitting.id, THIS_TERM);
  await hold(id, heir.id, NEXT_TERM);
  await handedOver(id);
  await signIn(context, SEEDED.admin);
  const pane = await openPosition(page, id, name);
  const ask = dialog(page);

  await click(removeButton(pane, sitting.name));
  await expect(ask).toContainText(`Remove ${sitting.name} from ${name}?`);
  await expect(ask).toContainText("Already handed over.");
  await expect(ask).not.toContainText("No longer an officer");
  await shot(page, testInfo, "remove-handed-over");
  await click(ask.getByRole("button", { name: "Cancel" }));

  await click(removeButton(pane, heir.name));
  await expect(ask).toContainText(`Remove ${heir.name} from ${name}?`);
  await click(ask.getByRole("button", { name: "Cancel" }));
  expect(await holderIds(id, NEXT_TERM)).toEqual([heir.id]);
});

test("Confirm in a current term that hasn't started, a holder comes off at once", async ({
  context,
  page,
}) => {
  const name = `Envoy ${t}`;
  const id = await newPosition(BOARD.id, name);
  const a = await person(`Ns${t}`);
  await hold(id, a.id, THIS_TERM);
  const { timeZone } = await getChapterSettings(getDb());
  [moved] = await query<{ s: string; e: string }>(
    "select starts_on::text as s, ends_on::text as e from terms where id = $1",
    [THIS_TERM],
  );
  await query("update terms set starts_on = $2 where id = $1", [
    THIS_TERM,
    addDays(chapterToday(timeZone), 3),
  ]);
  await signIn(context, SEEDED.admin);
  const pane = await openPosition(page, id, name);
  await click(removeButton(pane, a.name));
  await expect(page.getByText(`Removed ${a.name}.`)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await holderIds(id, THIS_TERM)).toEqual([]);
});

test("Confirm with no executive board, a banner says so and Choose a group opens a group's form with Executive board ticked", async ({
  context,
  page,
}, testInfo) => {
  await query("update groups set is_executive_board = false where id = $1", [
    BOARD.id,
  ]);
  await signIn(context, SEEDED.admin);
  await page.goto("/groups");
  await expect(page.getByText("No executive board.")).toBeVisible();
  await shot(page, testInfo, "no-executive-board");
  await click(control(page, "Choose a group"));
  await expect(
    dialog(page).getByRole("checkbox", { name: /^Executive board/ }),
  ).toBeChecked();
});

test("Confirm past terms show ten at a time, a run with nobody is one line, and Add past term offers the terms with nobody on record", async ({
  context,
  page,
}, testInfo) => {
  const g = await newGroup(`Long ${t}`);
  const name = `Elder ${t}`;
  const id = await newPosition(g, name);
  const gone = await person(`Lf${t}`);
  const term = (k: number) => `Old ${k} ${t}`;
  for (let k = 0; k < 15; k++) {
    const [made] = await query<{ id: string }>(
      "insert into terms (name, starts_on, ends_on) values ($1, $2, $3) returning id",
      [term(k), `${1980 + k}-01-10`, `${1980 + k}-05-10`],
    );
    if (k !== 11 && k !== 12) await hold(id, gone.id, made!.id);
  }
  await query("update members set removed_at = now() where id = $1", [gone.id]);

  await signIn(context, SEEDED.admin);
  const holders = box(await openPosition(page, id, name), "Holders");
  await expect(holders.getByText(term(14))).toBeVisible();
  // Someone who has left the chapter is named like anyone else.
  await expect(holders.getByText(gone.name).first()).toBeVisible();
  await expect(
    holders.getByText(`${term(11)} to ${term(12)} · No record`),
  ).toBeVisible();
  await expect(holders.getByText(term(0))).toHaveCount(0);
  await shot(page, testInfo, "holders-history");
  await click(holders.getByRole("button", { name: /^Show more/ }));
  await expect(holders.getByText(term(0))).toBeVisible();

  await click(control(holders, "Add past term"));
  await expect(page.getByRole("menuitem", { name: term(12) })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: term(14) })).toHaveCount(0);
  await expect(
    page.getByRole("menuitem", { name: "Other term…" }),
  ).toBeVisible();
  await click(page.getByRole("menuitem", { name: "Spring 2026" }));
  await expect(
    holders.getByRole("combobox", { name: "Add member, Spring 2026" }),
  ).toBeVisible();
});
