import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  requirements,
  requirementTerms,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, click, shot } from "./shell-helpers";
import { makeAccountType, makeMember, tag, THIS_TERM } from "./roster-helpers";
import {
  box,
  details,
  hold,
  newGroup,
  newPosition,
  sweep,
} from "./groups-page-helpers";
import {
  expectInitialsOnly,
  expectPhoto,
  givePhoto,
} from "./member-photos-helpers";

// Member photos on avatars: wherever HQ draws a member's avatar it shows their
// photo when they have one and their initials when they don't. The account
// button (the avatar in the app bar on phones, the name at the bottom of the
// sidebar on desktop) and two lists that show other members: the holders of a
// position and a requirement's leaderboard.
//
// A photo is added the way a member adds it, on Edit profile, so what the page
// shows is what was saved. Members are made with a tag in their last name and
// found by it; every spec shares one database.
//
// Manual checks: how the photo is cropped in the circle at each avatar size.

needsDatabase();

const accountButton = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(name) });

test(
  "Confirm the account button shows the signed-in member's photo when they have one",
  { tag: "@both" }, // the avatar in the app bar on phones, the sidebar's account button on desktop
  async ({ browser, context, page }, testInfo) => {
    const t = tag();
    const me = await makeMember({
      firstName: "Alexandra",
      lastName: `Quill${t}`,
      signIn: true,
    });
    await givePhoto(browser, me);
    await signIn(context, me.email);
    await page.goto("/");
    const button = accountButton(page, `Alexandra Quill${t}`);
    await expect(button).toBeVisible();
    await expectPhoto(button);
    await shot(page, testInfo, "account-button-photo");
  },
);

test(
  "Confirm the account button shows the member's initials when they have no photo",
  { tag: "@both" }, // same button, laid out differently by size
  async ({ context, page }, testInfo) => {
    const t = tag();
    const me = await makeMember({
      firstName: "Alexandra",
      lastName: `Quill${t}`,
      signIn: true,
    });
    await signIn(context, me.email);
    await page.goto("/");
    const button = accountButton(page, `Alexandra Quill${t}`);
    await expect(button).toBeVisible();
    await expectInitialsOnly(button, "AQ");
    await shot(page, testInfo, "account-button-initials");
  },
);

test("Confirm a position's holders show their photos, and initials for a holder with none", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const t = tag();
  const group = await newGroup(`Photo group ${t}`);
  const position = await newPosition(group, `Photo position ${t}`);
  try {
    const withPhoto = await makeMember({
      firstName: "Alexandra",
      lastName: `Quill${t}`,
      signIn: true,
    });
    const without = await makeMember({
      firstName: "Blair",
      lastName: `Reed${t}`,
      signIn: true,
    });
    await hold(position, withPhoto.id, THIS_TERM);
    await hold(position, without.id, THIS_TERM);
    await givePhoto(browser, withPhoto);

    // The seeded admin can open the Groups and positions page.
    await signIn(context, SEEDED.admin);
    await page.goto(`/groups?position=${position}`);
    const pane = details(page, `Photo position ${t}`);
    await expect(pane).toBeVisible();
    const holders = box(pane, "Holders");
    const photoRow = holders
      .getByRole("listitem")
      .filter({ hasText: `Alexandra Quill${t}` });
    const plainRow = holders
      .getByRole("listitem")
      .filter({ hasText: `Blair Reed${t}` });
    await expectPhoto(photoRow);
    await expectInitialsOnly(plainRow, "BR");
    await shot(page, testInfo, "holders-photos");
  } finally {
    await sweep(t);
  }
});

test("Confirm a leaderboard shows members' photos, and initials for a member with none", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const t = tag();
  const db = getDb();
  const type = await makeAccountType(`Photo board type ${t}`);
  const viewer = await makeMember({
    firstName: "Vic",
    lastName: `Viewer${t}`,
    signIn: true,
    typeId: type.id,
  });
  const withPhoto = await makeMember({
    firstName: "Alexandra",
    lastName: `Quill${t}`,
    signIn: true,
    typeId: type.id,
  });
  const without = await makeMember({
    firstName: "Blair",
    lastName: `Reed${t}`,
    typeId: type.id,
  });
  const name = `Photo board ${t}`;
  const [r] = await db
    .insert(requirements)
    .values({ name, color: "green", kind: "hours" })
    .returning({ id: requirements.id });
  await db
    .insert(requirementTerms)
    .values({ requirementId: r!.id, termId: THIS_TERM });
  for (const [m, amount] of [
    [withPhoto, 120],
    [without, 60],
  ] as const) {
    await db.insert(credits).values({
      requirementId: r!.id,
      termId: THIS_TERM,
      memberId: m.id,
      amount,
    });
  }
  await givePhoto(browser, withPhoto);

  await signIn(context, viewer.email);
  await page.goto("/leaderboards");
  const tab = page.getByRole("tab", { name, exact: true });
  const more = page.getByRole("tab", { name: /^More/ });
  await expect(tab.or(more).first()).toBeVisible();
  if (await tab.isVisible()) {
    await click(tab);
  } else {
    await click(more);
    await click(page.getByRole("menuitem", { name, exact: true }));
  }
  const entries = page
    .getByRole("main")
    .getByRole("row")
    .or(page.getByRole("main").getByRole("listitem"));
  const photoRow = entries.filter({ hasText: `Quill${t}` }).first();
  const plainRow = entries.filter({ hasText: `Reed${t}` }).first();
  await expect(photoRow).toBeVisible();
  await expectPhoto(photoRow);
  await expectInitialsOnly(plainRow, "BR");
  await shot(page, testInfo, "leaderboard-photos");
});
