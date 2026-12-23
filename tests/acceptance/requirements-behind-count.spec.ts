import { eq } from "drizzle-orm";
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  members,
  requirements,
  requirementTargets,
  requirementTerms,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { THIS_TERM, makeAccountType, makeMember, tag } from "./roster-helpers";
import { SEEDED, needsDatabase, shot } from "./shell-helpers";

// Manage requirements, the Behind figure (/requirements). On desktop it is
// the table's Behind column (a number, "0" when nobody is behind); on phones
// and tablets the row has a "3 behind" label when anyone is behind and
// nothing when nobody is. A counter-only requirement has nothing required, so
// nobody is behind on it: "0" on desktop, no label on phones.
//
// Choices the tests pin down:
// - A member who can no longer meet a requirement ("Can't meet") is behind,
//   and worse, so the count includes them, as Reports' "Behind on" does. That
//   status only exists for percentage requirements, which the percentage
//   progress tests cover, so no fixture here depends on it.
// - The count is of the members the requirement's progress table lists:
//   members still in the chapter who owe it or have credit on it. A removed
//   member, or someone who owes nothing and has no credit, is not counted.
//
// The clock can't be pinned here, so the fixtures only use amounts that read
// the same on any day of the term: any credit under the target is behind
// (the target is 100h and the pace is never zero before the term's last
// day), and credit of the whole target is met.

needsDatabase();

const MAIN = (page: Page) => page.getByRole("main");
const isDesktop = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024;

/** A requirement owing 100h to one account type, with members and credit. */
async function setUp(
  kind: "hours" | "counter",
  people: { minutes: number; type?: boolean; removed?: boolean }[],
) {
  const db = getDb();
  const t = tag();
  const type = await makeAccountType(`Lagging type ${t}`);
  const name = `Tally ${t}`;
  const [r] = await db
    .insert(requirements)
    .values({ name, color: "green", kind })
    .returning({ id: requirements.id });
  await db
    .insert(requirementTerms)
    .values({ requirementId: r!.id, termId: THIS_TERM });
  if (kind === "hours") {
    await db.insert(requirementTargets).values({
      requirementId: r!.id,
      termId: THIS_TERM,
      accountTypeId: type.id,
      amount: 6000,
    });
  }
  for (const [i, p] of people.entries()) {
    const m = await makeMember({
      lastName: `Count${t}${String.fromCharCode(97 + i)}`,
      typeId: p.type === false ? undefined : type.id,
    });
    if (p.minutes) {
      await db.insert(credits).values({
        requirementId: r!.id,
        termId: THIS_TERM,
        memberId: m.id,
        amount: p.minutes,
      });
    }
    if (p.removed) {
      await db
        .update(members)
        .set({ removedAt: new Date() })
        .where(eq(members.id, m.id));
    }
  }
  return { id: r!.id, name };
}

async function openList(page: Page) {
  await page.goto("/requirements");
  await expect(
    page.getByRole("heading", { name: "Manage requirements", level: 1 }),
  ).toBeVisible();
}

/** The requirement's row: a table row on desktop, a link row otherwise. */
function rowOf(page: Page, name: string): Locator {
  return isDesktop(page)
    ? MAIN(page).getByRole("row").filter({ hasText: name })
    : MAIN(page).getByRole("link", { name: new RegExp(name) });
}

/** The figure Behind shows for the row: a number on desktop, else the label. */
async function expectBehind(page: Page, name: string, count: number) {
  const row = rowOf(page, name);
  await expect(row).toBeVisible();
  if (isDesktop(page)) {
    await expect(row.getByRole("cell").last()).toHaveText(String(count));
  } else if (count > 0) {
    await expect(row).toContainText(`${count} behind`);
  } else {
    await expect(row).not.toContainText(/\d+ behind/);
  }
}

test("Confirm a requirement with 3 members behind on it shows 3 in the list's Behind figure", async ({
  context,
  page,
}, testInfo) => {
  const s = await setUp("hours", [
    { minutes: 60 }, // 1h of 100h: behind
    { minutes: 120 }, // 2h of 100h: behind
    { minutes: 0 }, // nothing yet: behind
    { minutes: 6000 }, // all of it: met, not behind
  ]);
  await signIn(context, SEEDED.exec);
  await openList(page);
  await expectBehind(page, s.name, 3);
  await shot(page, testInfo, "requirements-behind-count");
});

test("Confirm the Behind figure is danger red when above 0 and muted 0 otherwise", async ({
  context,
  page,
}) => {
  test.skip(!isDesktop(page), "The column is on desktop; phones have a label.");
  const some = await setUp("hours", [{ minutes: 60 }]);
  const none = await setUp("hours", [{ minutes: 6000 }]);
  await signIn(context, SEEDED.exec);
  await openList(page);
  const cell = (name: string) => rowOf(page, name).getByRole("cell").last();
  await expect(cell(some.name)).toHaveText("1");
  await expect(cell(none.name)).toHaveText("0");
  const color = (c: Locator) => c.evaluate((e) => getComputedStyle(e).color);
  expect(await color(cell(some.name))).not.toBe(await color(cell(none.name)));
  expect(
    await cell(some.name).evaluate((e) => getComputedStyle(e).fontWeight),
  ).toBe("600");
});

test("Confirm a requirement nobody is behind on shows 0 on desktop and no behind label on phones", async ({
  context,
  page,
}) => {
  const s = await setUp("hours", [{ minutes: 6000 }, { minutes: 6000 }]);
  await signIn(context, SEEDED.exec);
  await openList(page);
  await expectBehind(page, s.name, 0);
});

test("Confirm a counter-only requirement shows 0 on desktop and no behind label on phones, even with credit on it", async ({
  context,
  page,
}) => {
  const s = await setUp("counter", [{ minutes: 4 }, { minutes: 1 }]);
  await signIn(context, SEEDED.exec);
  await openList(page);
  await expectBehind(page, s.name, 0);
});

test("Confirm the Behind figure counts only the members the progress table shows, and matches its Behind rows", async ({
  context,
  page,
}) => {
  const s = await setUp("hours", [
    { minutes: 60 }, // behind, shown
    { minutes: 0 }, // behind, shown
    { minutes: 60, removed: true }, // behind, but removed: not shown
    { minutes: 0, removed: true }, // owes it, removed: not shown
    { minutes: 0, type: false }, // owes nothing, no credit: not shown
    { minutes: 6000 }, // met, shown
  ]);
  await signIn(context, SEEDED.exec);
  await openList(page);
  await expectBehind(page, s.name, 2);

  await page.goto(`/requirements/${s.id}`);
  await expect(MAIN(page).getByRole("table")).toBeVisible();
  const rows = MAIN(page)
    .getByRole("row")
    .filter({ hasText: /Count[0-9a-f]{8}/ });
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: "Behind" })).toHaveCount(2);
});
