import { like } from "drizzle-orm";
import { signIn } from "../support/auth";
import { getDb } from "@/server/db/index.ts";
import { seedAccountTypes, seedTerms } from "@/server/db/seed.ts";
import { memberAccountTypes, members } from "@/server/db/schema.ts";
import { test, expect } from "../support/test";
import {
  SEEDED,
  click,
  needsDatabase,
  seenText,
  showMore,
} from "./shell-helpers";

// Long results. Needs more than 20 members, so each project adds 45
// of its own (named after the project, so the phone and desktop runs don't
// collide) and removes them afterwards. ponytail: this writes to the shared e2e
// database; the seed has only 8 members.
//
// A single type is one flat list of 20 rows
// and "Show more", never endless scroll; several types are boxes of 5 rows
// and "Show all 45 members".

needsDatabase();
test.describe.configure({ mode: "serial" });

const COUNT = 45;
const prefix = (project: string) => `Zzbulk${project}`;

test.beforeAll(async ({}, info) => {
  const db = getDb();
  const first = prefix(info.project.name);
  const rows = Array.from({ length: COUNT }, (_, i) => ({
    firstName: first,
    lastName: `Person${String(i).padStart(2, "0")}`,
  }));
  const added = await db
    .insert(members)
    .values(rows)
    .returning({ id: members.id });
  await db.insert(memberAccountTypes).values(
    added.map((m) => ({
      memberId: m.id,
      termId: seedTerms.fall2026.id,
      accountTypeId: seedAccountTypes.active.id,
    })),
  );
});

test.afterAll(async ({}, info) => {
  await getDb()
    .delete(members)
    .where(like(members.firstName, prefix(info.project.name)));
});

const rows = (page: import("@playwright/test").Page, project: string) =>
  page
    .getByRole("main")
    .getByRole("link", { name: new RegExp(prefix(project)) });

test("Confirm several types show boxes of 5 rows, and Show all 45 members shows the rest in place", async ({
  context,
  page,
}, info) => {
  const q = prefix(info.project.name).toLowerCase();
  await signIn(context, SEEDED.plain);
  await page.goto(`/search?q=${q}&types=members,groups,events,pages`);
  await expect(rows(page, info.project.name)).toHaveCount(5);
  await expect(page.getByText("Members 45").first()).toBeVisible();
  const showAll = page
    .getByRole("button", { name: "Show all 45 members" })
    .or(page.getByRole("link", { name: "Show all 45 members" }));
  // The button reads Show all; its name still says what and how many.
  await expect.poll(() => seenText(showAll)).toBe("Show all");
  await click(showAll);
  await expect(rows(page, info.project.name)).toHaveCount(COUNT);
  await expect(page).toHaveURL(/search/);
});

test("Confirm a single type shows 20 rows and Show more shows the next 20, without scrolling", async ({
  context,
  page,
}, info) => {
  const q = prefix(info.project.name).toLowerCase();
  await signIn(context, SEEDED.plain);
  await page.goto(`/search?q=${q}&types=members`);
  await expect(rows(page, info.project.name)).toHaveCount(20);
  // Never endless scrolling: reaching the bottom adds nothing.
  await page.mouse.wheel(0, 100_000);
  await page.waitForTimeout(500);
  await expect(rows(page, info.project.name)).toHaveCount(20);
  await click(await showMore(page, 20, 45));
  await expect(rows(page, info.project.name)).toHaveCount(40);
});
