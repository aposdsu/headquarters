import type { Page } from "@playwright/test";
import { isNotNull } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { sharedFileStars, sharedFiles } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { click, needsDatabase, shot } from "./shell-helpers";
import {
  MAIN,
  dayWord,
  escapeRegExp,
  fileInAddress,
  makeMember,
  previewOf,
  seedFile,
  tag,
} from "./shared-files-helpers";

// Home's Recently shared files box: the 3 newest files of the whole chapter, so
// it can only be checked while no other test is adding files, and with the files
// other tests left behind out of the list. The box is a
// <section> with the heading "Recently shared files", an "All files" link in its
// header, and one list item per file holding a link or button that opens the
// file's preview at /files?file=<address>.

needsDatabase();

const HOUR = 3_600_000;

const box = (page: Page) =>
  MAIN(page)
    .locator("section")
    .filter({
      has: page.getByRole("heading", {
        name: "Recently shared files",
        exact: true,
      }),
    })
    .last();

async function reader(context: Parameters<typeof signIn>[0]) {
  const member = await makeMember({ lastName: `Reader${tag()}`, signIn: true });
  await signIn(context, member.email);
}

/**
 * Empties the list of shared files and returns what puts it back. Only for a
 * test that runs by itself. Deleting a file also deletes its stars, so those are
 * kept too; folders are left alone.
 */
async function emptyTheList() {
  const db = getDb();
  const files = await db.select().from(sharedFiles);
  const stars = await db
    .select()
    .from(sharedFileStars)
    .where(isNotNull(sharedFileStars.fileId));
  await db.delete(sharedFiles);
  return async () => {
    await db.delete(sharedFiles);
    if (files.length) await db.insert(sharedFiles).values(files);
    if (stars.length) await db.insert(sharedFileStars).values(stars);
  };
}

test("Confirm Recently shared files lists the 3 newest files with who added them and when, links to All files, and opens a file's preview", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const adder = await makeMember({
    firstName: "Priya",
    lastName: `Raman${t}`,
  });
  const made: { id: string; name: string; slug: string; addedAt: Date }[] = [];
  // Other tests leave files behind, some dated ahead of now.
  const restore = await emptyTheList();
  try {
    for (const [name, hours] of [
      // Added out of date order, so the box has to sort them by date.
      ["Second", 3],
      ["Oldest", 1],
      ["Newest", 4],
      ["Third", 2],
    ] as const) {
      const addedAt = new Date(Date.now() + hours * HOUR);
      const file = await seedFile({
        name: `${name} ${t}`,
        addedBy: adder.id,
        kind: "doc",
        addedAt,
      });
      made.push({ ...file, addedAt });
    }
    const [second, oldest, newest, third] = made as [
      (typeof made)[number],
      (typeof made)[number],
      (typeof made)[number],
      (typeof made)[number],
    ];

    await reader(context);
    await page.goto("/");
    const files = box(page);
    const rows = files.getByRole("listitem");

    await expect(rows).toHaveCount(3);
    await expect(rows).toContainText([newest.name, second.name, third.name]);
    for (const [i, f] of [newest, second, third].entries()) {
      await expect(rows.nth(i)).toContainText(
        new RegExp(
          `Added ${dayWord(f.addedAt.toISOString())}(, \\d{4})? by Priya ${escapeRegExp(adder.lastName)}`,
        ),
      );
    }
    await expect(files).not.toContainText(oldest.name);
    await expect(
      files.getByRole("link", { name: "All files", exact: true }),
    ).toHaveAttribute("href", "/files");
    await shot(page, testInfo, "home-recently-shared-files");

    const name = new RegExp(escapeRegExp(newest.name));
    await click(
      rows
        .nth(0)
        .getByRole("link", { name })
        .or(rows.nth(0).getByRole("button", { name })),
    );
    const preview = previewOf(page);
    await expect(preview).toBeVisible();
    await expect(
      preview.getByText(newest.name, { exact: true }).first(),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/files");
    expect(fileInAddress(page)).toBe(newest.slug);
  } finally {
    await restore();
  }
});

test("Confirm Recently shared files says No shared files yet when there are none", async ({
  context,
  page,
}, testInfo) => {
  const restore = await emptyTheList();
  try {
    await reader(context);
    await page.goto("/");
    await expect(box(page)).toContainText("No shared files yet.");
    await expect(
      box(page).getByRole("link", { name: "All files", exact: true }),
    ).toBeVisible();
    await shot(page, testInfo, "home-no-shared-files");
  } finally {
    await restore();
  }
});
