import { offURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  holdSetupState,
  unfinishSetup,
  type Unfinished,
} from "./setup-checklist-helpers";
import { SEEDED, needsDatabase, openMenu } from "./shell-helpers";

// With the chapter-setup switch off (second server) the checklist doesn't
// exist, even for an admin of a chapter that hasn't finished setup. Its
// actions answering not found is in setup-checklist.test.ts.
//
// It unfinishes setup in the database both servers share, so it runs apart from
// all other specs.

needsDatabase();
test.use({ baseURL: offURL });

let release: (() => Promise<void>) | undefined;
let chapter: Unfinished | undefined;

test.beforeEach(async ({}, testInfo) => {
  if (!process.env.DATABASE_URL) return;
  release = await holdSetupState(testInfo);
  chapter = await unfinishSetup();
});
test.afterEach(async () => {
  try {
    await chapter?.restore();
  } finally {
    await release?.();
    chapter = release = undefined;
  }
});

test("Confirm the setup addresses answer not found while chapter-setup is off, and neither the menu nor the home page points to them", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  for (const path of ["/setup", "/setup/leaders"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
  }

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Home" }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("main").getByRole("link", { name: /See all steps/ }),
  ).toHaveCount(0);
  const menu = await openMenu(page);
  await expect(
    menu.getByRole("link", { name: "Home", exact: true }).first(),
  ).toBeVisible();
  await expect(menu.getByRole("link", { name: "Setup checklist" })).toHaveCount(
    0,
  );
});
