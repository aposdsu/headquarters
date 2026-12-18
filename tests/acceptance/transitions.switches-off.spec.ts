import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";
import { THIS_TERM, NEXT_TERM, makePosition } from "./transitions-helpers";
import { makeMember, tag } from "./roster-helpers";

// With the transitions switch off (second server, port 3101, every switch off)
// the hand-over task's address answers not found, even for an admin, and no
// menu entry or link points to it. The actions refusing with only
// transitions off is in transitions.test.ts.

needsDatabase();
test.use({ baseURL: offURL });

test("Confirm the hand-over task and a position's page answer not found while transitions is off, and nothing in the menu points to a hand-over", async ({
  context,
  page,
}) => {
  const t = tag();
  const out = await makeMember({ lastName: `Out${t}`, signIn: true });
  const position = await makePosition({ outgoing: [out] });
  const db = getDb().$client;
  const task = (
    await db.query(
      "insert into tasks (title, term_id, due_on, how) values ($1, $2, '2099-01-01', 'transition') returning id",
      [`Hand over ${position.name}`, THIS_TERM],
    )
  ).rows[0].id as string;
  await db.query(
    "insert into position_transitions (position_id, from_term_id, to_term_id, task_id) values ($1, $2, $3, $4)",
    [position.id, THIS_TERM, NEXT_TERM, task],
  );

  await signIn(context, SEEDED.admin);
  for (const path of [`/tasks/${task}`, position.url]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }

  const res = await page.goto("/");
  expect(res?.status()).toBe(200);
  const menu = await openMenu(page);
  await expect(menu.getByRole("link", { name: /hand.?over/i })).toHaveCount(0);
  await expect(
    page.getByRole("main").getByRole("link", { name: /hand.?over/i }),
  ).toHaveCount(0);
});
