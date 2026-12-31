import type { Locator, Page } from "@playwright/test";
import { inArray } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { chapterSettings } from "../../server/db/schema.ts";
import { seedAccountTypes } from "../../server/db/seed.ts";
import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import {
  TREE,
  bigOf,
  lineIn,
  lineName,
  signInAs,
  world,
} from "./family-tree-helpers";
import { makeMember } from "./roster-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

// What PNMs see of families and of lines, bigs and littles is one setting for
// the whole chapter, so this runs apart from the other family tree specs and
// puts it back.

needsDatabase();

const NAMES = ["pnmsSeeFamilies", "pnmsSeeLines"];
const reset = () =>
  getDb().delete(chapterSettings).where(inArray(chapterSettings.name, NAMES));
test.beforeEach(reset);
test.afterEach(reset);

/** Opens "PNM visibility" from Membership's header. */
async function openWhatPnmsSee(page: Page) {
  await page.goto("/members/manage");
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: "More for Membership" }));
  }
  await click(page.getByRole("button", { name: "PNM visibility" }));
  const dialog = page.getByRole("dialog", { name: "PNM visibility" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * The one of them that shows: while part of a page is still arriving it's in a
 * hidden box first, so for a moment the same words are there twice.
 */
const shown = (found: Locator) => found.filter({ visible: true }).first();

test("Confirm an officer with Manage families chooses in Membership whether PNMs see families, and lines with bigs and littles, and a PNM's pages follow each choice", async ({
  page,
  browser,
}, testInfo) => {
  const w = await world();
  const family = await w.family("Phoenix");
  const big = await w.person("Ben");
  await lineIn(big, family);
  const pnm = await makeMember({
    firstName: "Alex",
    lastName: `Alexson${w.t}`,
    typeId: seedAccountTypes.pnm.id,
    signIn: true,
  });
  const alex = { ...pnm, last: pnm.lastName, name: `Alex Alexson${w.t}` };
  await bigOf(big, alex);

  const theirs = await browser.newContext(testInfo.project.use);
  try {
    await signIn(theirs, pnm.email);
    const their = await theirs.newPage();
    const line = their.getByText(new RegExp(lineName(big)));
    const familyName = their.getByText(new RegExp(family.title));
    const open = async (path: string) => {
      await their.goto(path);
      await expect(their.getByRole("heading", { level: 1 })).toBeVisible();
    };

    // To start: nothing about families anywhere, on their own profile too.
    await open(`/members/${alex.id}`);
    await expect(line).toHaveCount(0);
    await expect(familyName).toHaveCount(0);
    await open("/members");
    await expect(their.getByRole("link", { name: "Family tree" })).toHaveCount(
      0,
    );
    await their.goto(TREE);
    await expect(their.getByText("This is no longer available")).toBeVisible();

    await signInAs(page, w, "manage-families", "manage-the-roster");
    const dialog = await openWhatPnmsSee(page);
    const families = dialog.getByRole("switch", { name: "Families" });
    const lines = dialog.getByRole("switch", {
      name: "Lines, bigs and littles",
    });
    await expect(
      dialog.getByText(/members whose status is .*Potential New Member/),
    ).toBeVisible();
    await expect(families).not.toBeChecked();
    await expect(lines).not.toBeChecked();
    await checkAccessibility(page);
    await shot(page, testInfo, "what pnms see");

    await click(lines);
    await expect(
      page.getByText("PNMs now see lines, bigs and littles."),
    ).toBeVisible();
    await open(`/members/${alex.id}`);
    await expect(shown(line)).toBeVisible();
    await expect(familyName).toHaveCount(0);
    await open(TREE);
    await expect(shown(line)).toBeVisible();
    await expect(their.getByText(/famil(y|ies)\b(?! tree)/i)).toHaveCount(0);
    await shot(their, testInfo, "tree without families");

    await click(families);
    await expect(page.getByText("PNMs now see families.")).toBeVisible();
    await open(`/members/${alex.id}`);
    await expect(shown(familyName)).toBeVisible();

    await click(lines);
    await expect(
      page.getByText("Lines, bigs and littles are hidden from PNMs."),
    ).toBeVisible();
    await open(`/members/${alex.id}`);
    await expect(shown(familyName)).toBeVisible();
    await expect(line).toHaveCount(0);
  } finally {
    await theirs.close();
  }
});

test("Confirm PNM visibility isn't offered without Manage families", async ({
  page,
}) => {
  const w = await world();
  await signInAs(page, w, "manage-the-roster");
  await page.goto("/members/manage");
  await expect(
    page.getByRole("heading", { level: 1, name: "Membership" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /PNM visibility|More for Membership/ }),
  ).toHaveCount(0);
});
