import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { offURL } from "../support/ports";
import { expect } from "../support/test";
import { makeMember } from "./roster-helpers";
import { click, shot } from "./shell-helpers";
import {
  asSystemAdmin,
  setBackups,
  test,
  withDefaultNameAndLogo,
  withoutAdmins,
} from "./system-page-helpers";

// Get started and Admins while Invitations and Roles and grants aren't on for
// everyone, which is every feature off here (the second server). An invitation
// couldn't be accepted yet, so the invite step points at Feature switches and
// Admins offers no way to make an admin, but still lists the admins it has. With
// both on, the same pages are in system-page.alone.spec.ts and
// system-admins.alone.spec.ts. One switch off alone can't be shown here, since
// both servers force every switch to one state: system-get-started.test.ts
// checks which are missing. They change the chapter's admins and name, so they
// run apart from all other specs.

test.use({ baseURL: offURL });

const FIRST_LINE = "Admins need Invitations and Roles and grants turned on.";
const SECOND_LINE =
  "Until both are on for everyone, nobody can be invited or made an admin.";

const getStarted = (page: Page) =>
  page.locator("section").filter({
    has: page.getByRole("heading", {
      level: 2,
      name: "Get started",
      exact: true,
    }),
  });

async function expectNoWayToAddAnAdmin(page: Page) {
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { level: 1, name: "Admins" }),
  ).toBeVisible();
  for (const name of ["Add an admin", "Invite the first admin"]) {
    await expect(
      page.getByRole("button", { name }),
      `no "${name}" button`,
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name }),
      `no "${name}" link`,
    ).toHaveCount(0);
  }
}

test("Confirm Get started lists Turn features on before Invite the first admin, and the invite step says to turn on Invitations and Roles and grants first and opens Feature switches", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(90_000);
  await setBackups([30]);
  await withDefaultNameAndLogo(() =>
    withoutAdmins(() =>
      asSystemAdmin(page, async () => {
        const started = getStarted(page);
        await expect(started).toBeVisible();
        const links = started.getByRole("link");
        await expect(links).toHaveCount(4);
        await expect(links.nth(0)).toContainText(
          "Give the app its name and logo",
        );
        await expect(links.nth(1)).toContainText("Turn features on");
        await expect(links.nth(1)).toContainText(
          "Start with Invitations and Roles and grants, so the first admin can join.",
        );
        // Every switch is off here, so the step says so, with the count.
        await expect(links.nth(1)).toContainText(/All \d+ are off/);
        await expect(links.nth(1)).not.toContainText(/\d+ of \d+ are on/);
        await expect(links.nth(2)).toContainText("Invite the first admin");
        await expect(links.nth(2)).toContainText(
          "Turn on Invitations and Roles and grants first. Until then, an invitation can't be accepted.",
        );
        await expect(links.nth(2)).not.toContainText(
          "An admin sets up the chapter",
        );
        await expect(links.nth(3)).toContainText("Add a second system admin");
        await shot(page, testInfo, "get-started-features-off");

        await click(links.nth(2));
        await expect(page).toHaveURL(/\/system\/feature-switches$/);
        await expect(
          page.getByRole("heading", { level: 1, name: "Feature switches" }),
        ).toBeVisible();
      }),
    ),
  );
});

test("Confirm Admins in a new copy with features off shows the info flash with Open feature switches, and no Add an admin or Invite the first admin", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.setTimeout(60_000);
  await withoutAdmins(() =>
    asSystemAdmin(page, async () => {
      await page.goto("/system/admins");
      const main = page.getByRole("main");
      await expect(main.getByText(FIRST_LINE)).toBeVisible();
      await expect(main.getByText(SECOND_LINE)).toBeVisible();
      await expectNoWayToAddAnAdmin(page);
      await shot(page, testInfo, "admins-features-off");

      await click(
        main
          .getByRole("link", { name: "Open feature switches" })
          .or(main.getByRole("button", { name: "Open feature switches" })),
      );
      await expect(page).toHaveURL(/\/system\/feature-switches$/);
    }),
  );
});

test("Confirm Admins with an admin already lists that admin and shows the same flash and no Add an admin while features are off, and the row's menu has no Remove admin role", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(60_000);
  const member = await makeMember({
    lastName: `NeedsFeatures${randomUUID().slice(0, 6)}`,
    signIn: true,
  });
  await withoutAdmins(() =>
    asSystemAdmin(page, async () => {
      await getDb().$client.query(
        "insert into admins (member_id) values ($1)",
        [member.id],
      );
      await page.goto("/system/admins");
      const main = page.getByRole("main");
      await expect(main.getByText(FIRST_LINE)).toBeVisible();
      await expect(main.getByText(SECOND_LINE)).toBeVisible();
      await expect(
        main
          .getByRole("link", { name: "Open feature switches" })
          .or(main.getByRole("button", { name: "Open feature switches" })),
      ).toBeVisible();
      await expectNoWayToAddAnAdmin(page);

      const row = main
        .getByRole("listitem")
        .filter({ hasText: member.lastName });
      await expect(row).toBeVisible();
      await expect(row).toContainText(/Admin since \w{3} \d{1,2}, \d{4}/);
      // With features off nothing is left for the menu to hold, so the app
      // leaves the "…" out; either way there is no way to remove the role.
      await expect(row.getByRole("button", { name: /^More for / })).toHaveCount(
        0,
      );
      await expect(
        page.getByRole("menuitem", { name: "Remove admin role…" }),
      ).toHaveCount(0);
    }),
  );
});
