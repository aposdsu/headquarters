import { signIn } from "../support/auth";
import { expect } from "../support/test";
import {
  SEEDED,
  click,
  expectMenuOrder,
  expectNotInMenu,
  isPhone,
  link,
  openMenu,
  shot,
} from "./shell-helpers";
import { asSystemAdmin, signInMember, test } from "./system-page-helpers";

// Only system admins open the system admin area. An admin runs the chapter, so
// nothing in the system admin's menu is theirs, however the admin role came to
// them, and no permission opens any of it.

const AREA = [
  "/system",
  "/system/feature-switches",
  "/system/feature-switches/roster",
  "/system/admins",
  "/system/system-admins",
  "/system/settings",
  "/system/files",
];

test("Confirm an admin, a former admin and a member get not found on every address under /system and find neither System nor Feature switches in their menu", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(90_000);
  const people = [
    async () => signInMember(context, { admin: true }),
    async () => signInMember(context, { formerAdmin: true }),
    async () => signIn(context, SEEDED.plain),
    async () => signIn(context, SEEDED.exec),
  ];
  for (const [i, become] of people.entries()) {
    await context.clearCookies();
    await become();
    for (const path of AREA) {
      const res = await page.goto(path);
      expect(res?.status(), `person ${i} opening ${path}`).toBe(404);
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: /^(System|Feature switches)$/,
        }),
      ).toHaveCount(0);
    }
    await page.goto("/");
    const menu = await openMenu(page);
    await expectNotInMenu(page, menu, [
      link("System"),
      link("Feature switches"),
    ]);
  }
  await shot(page, testInfo, "no-system-area");
});

test("Confirm the Permissions page offers no System page access or Change feature switches, and an admin's page for adding admins has no way to give either", async ({
  page,
  context,
}) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/permissions");
  await expect(page.getByText(/System page access/i)).toHaveCount(0);
  await expect(page.getByText(/Change feature switches/i)).toHaveCount(0);
  await page.goto("/permissions?tab=admins");
  await expect(page.getByText(/System page access/i)).toHaveCount(0);
  await expect(page.getByText(/Who else can/i)).toHaveCount(0);
});

test("Confirm the system admin's menu lists System, Services, Feature switches, Admins, System admins, Logs, Settings, then Help and the person's own name (the account button on a desktop, Your account on a phone), never System admin in place of it, and on a phone the tabs are System, Services, Feature switches, Logs and Settings", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  await asSystemAdmin(page, async (me) => {
    const phone = isPhone(page);
    if (phone) {
      const tabs = page.getByRole("navigation", { name: "Main pages" });
      // Under 30rem the tab labels are hidden and the links are named by aria-label.
      expect(
        await tabs
          .getByRole("link")
          .evaluateAll((links) =>
            links.map(
              (a) => a.getAttribute("aria-label") ?? a.textContent?.trim(),
            ),
          ),
      ).toEqual(["System", "Services", "Feature switches", "Logs", "Settings"]);
      await click(page.getByRole("button", { name: "Open menu" }));
    }
    const scope = phone
      ? page.getByRole("dialog").first()
      : page.locator("body");
    await expectMenuOrder(page, scope, [
      link("System"),
      link("Services"),
      link("Feature switches"),
      link("Admins"),
      link("System admins"),
      link("Logs"),
      link("Settings"),
      link("Help"),
      // The desktop's account button holds the person's name; the phone's
      // drawer ends with Your account, since the name is on the avatar there.
      phone
        ? link("Your account")
        : [`${me.firstName} ${me.lastName}`, "button"],
    ]);
    await expect(scope.getByText("System admin", { exact: true })).toHaveCount(
      0,
    );
    await shot(page, testInfo, "system-admin-menu-order");
  });
});
