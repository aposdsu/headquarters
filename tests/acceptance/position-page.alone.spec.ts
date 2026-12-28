// A position's page when no term follows this one. Which terms exist is read by
// every screen, so this runs apart from the other specs: it moves the later
// terms into the past and puts their dates back.
import { chapterToday } from "../../server/chapter-time.ts";
import { signIn } from "../support/auth";
import { test } from "../support/test";
import { expectUnderlined } from "./link-underline-helpers";
import { query } from "./officer-table-helpers";
import { tag } from "./roster-helpers";
import { SEEDED, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

type Term = { id: string; starts_on: string; ends_on: string };
let moved: Term[] = [];

const setDates = (id: string, from: string, to: string) =>
  query("update terms set starts_on = $2, ends_on = $3 where id = $1", [
    id,
    from,
    to,
  ]);

test.afterEach(async () => {
  for (const t of moved) await setDates(t.id, t.starts_on, t.ends_on);
  moved = [];
});

test("Confirm a position's page with no next term underlines the link to add one under Terms", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [group] = await query<{ id: string }>(
    "insert into groups (name) values ($1) returning id",
    [`Lanterns ${t}`],
  );
  const [position] = await query<{ id: string }>(
    "insert into positions (group_id, name) values ($1, $2) returning id",
    [group!.id, `Lamplighter ${t}`],
  );
  moved = await query<Term>(
    `select id, starts_on::text, ends_on::text from terms
       where starts_on > (select ends_on from terms where $1 between starts_on and ends_on)`,
    [chapterToday("America/Los_Angeles")],
  );
  for (const [i, term] of moved.entries()) {
    await setDates(term.id, `${1990 + i}-01-01`, `${1990 + i}-05-01`);
  }

  await signIn(context, SEEDED.admin);
  await page.goto(`/groups/${group!.id}/positions/${position!.id}`);
  const link = page.getByRole("link", {
    name: "Add one in Settings, under Terms",
  });
  await expectUnderlined(page, link);
  await shot(page, testInfo, "no-next-term");
});
