// Groups and positions when no term follows this one. Which terms exist is read
// by every screen, so this runs apart from the other specs: it moves the later
// terms into the past and puts their dates back.
import { chapterToday } from "../../server/chapter-time.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { tag } from "./roster-helpers";
import { SEEDED, click, control, needsDatabase, shot } from "./shell-helpers";
import {
  box,
  dialog,
  list,
  newGroup,
  newPosition,
  openPosition,
  query,
  sweep,
} from "./groups-page-helpers";

needsDatabase();

type Term = { id: string; starts_on: string; ends_on: string };
let moved: Term[] = [];
let t = "";

const setDates = (id: string, from: string, to: string) =>
  query("update terms set starts_on = $2, ends_on = $3 where id = $1", [
    id,
    from,
    to,
  ]);

test.afterEach(async () => {
  for (const term of moved) {
    await setDates(term.id, term.starts_on, term.ends_on);
  }
  moved = [];
  if (t) await sweep(t);
});

test("Confirm with no next term, there's no Assign button and Holders offers Add next term", async ({
  context,
  page,
}, testInfo) => {
  t = tag();
  const group = await newGroup(`Lanterns ${t}`);
  const name = `Lamplighter ${t}`;
  const position = await newPosition(group, name);
  // The next term is the first to start after today, whether or not today is in
  // a term.
  moved = await query<Term>(
    "select id, starts_on::text, ends_on::text from terms where starts_on > $1",
    [chapterToday("America/Los_Angeles")],
  );
  for (const [i, term] of moved.entries()) {
    await setDates(term.id, `${1960 + i}-01-01`, `${1960 + i}-05-01`);
  }

  await signIn(context, SEEDED.admin);
  await page.goto("/groups");
  await expect(list(page)).toBeVisible();
  await expect(
    list(page).getByRole("button", { name: /^Assign / }),
  ).toHaveCount(0);
  const holders = box(await openPosition(page, position, name), "Holders");
  await click(control(holders, "Add next term"));
  await expect(dialog(page)).toContainText("Add next term");
  await expect(dialog(page).getByLabel("First day")).toBeVisible();
  await shot(page, testInfo, "add-next-term");
});
