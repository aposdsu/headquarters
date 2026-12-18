// The Feature switches page: the list at /system/feature-switches and a page
// per switch at /system/feature-switches/{name}, for the system admin and for
// admins it gave "Change feature switches". The server side is in
// feature-switches-page.test.ts. These change the switches' stored rows, which
// the whole chapter shares, so this file runs apart from all other specs.
import { TESTERS_GROUP_ID } from "../../server/db/schema.ts";
import { getDb } from "../../server/db/index.ts";
import { changeSwitch } from "../../server/features/command.ts";
import { listReach } from "../../server/features/check.ts";
import { FEATURES } from "../../server/features/list.ts";
import { signIn } from "../support/auth";
import { checkAccessibility, expect } from "../support/test";
import {
  box,
  clearSwitch,
  dialog,
  dropSwitchGrant,
  expectRefused,
  expectSwitchPage,
  makeHolder,
  newPerson,
  pick,
  radio,
  save,
  setSwitch,
  signInSwitchAdmin,
  storedState,
  test,
} from "./feature-switches-page-helpers";
import { tag } from "./roster-helpers";
import {
  click,
  control,
  expectMenuOrder,
  expectNotInMenu,
  heading,
  isPhone,
  link,
  openMenu,
  shot,
} from "./shell-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import { seedGroups } from "../../server/db/seed.ts";

const LIST = "/system/feature-switches";
const at = (name: string) => `${LIST}/${name}`;
const BOX = "Who can change feature switches";

test("Confirm the system admin sees every switch in the code's order with what it covers, who sees it and who last changed it", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const changer = await newPerson();
  const chosen = await newPerson();
  await setSwitch("audit-log", "off");
  await setSwitch("notifications", "everyone", { by: changer.id });
  await setSwitch("roster", "some", {
    groupId: TESTERS_GROUP_ID,
    memberId: chosen.id,
  });
  await clearSwitch("requirements");
  const reached = (await listReach(getDb(), "roster")).length;

  await asSystemAdmin(page, async () => {
    await page.goto(LIST);
    await expectSwitchPage(page, "Feature switches");
    await expect(
      page.getByText(
        "Features still being built. Changes reach everyone within a minute.",
      ),
    ).toBeVisible();

    const main = page.getByRole("main");
    await expect(main.getByText(FEATURES[0].covers)).toBeVisible();
    const text = await main.innerText();
    const positions = FEATURES.map((f) => text.indexOf(f.covers));
    expect(positions, "every switch is listed").not.toContain(-1);
    expect(positions, "in the code's order").toEqual(
      [...positions].sort((a, b) => a - b),
    );

    // A table row on desktop, a link row on phones.
    const row = (name: string) => {
      const f = FEATURES.find((x) => x.name === name)!;
      return main
        .getByRole(isPhone(page) ? "link" : "row")
        .filter({ hasText: f.covers });
    };
    for (const f of FEATURES) {
      await expect(row(f.name)).toContainText(f.label);
    }
    await expect(row("audit-log")).toContainText("Off");
    await expect(row("audit-log")).toContainText(
      /[A-Z][a-z]{2} \d{1,2} by a developer/,
    );
    await expect(row("notifications")).toContainText("Everyone");
    await expect(row("notifications")).toContainText(`by ${changer.name}`);
    await expect(row("roster")).toContainText("Some people");
    await expect(row("roster")).toContainText("Testers");
    await expect(row("roster")).toContainText(chosen.name);
    await expect(row("roster")).toContainText(
      new RegExp(`· ${reached} (person|people)`),
    );
    if (!isPhone(page)) {
      await expect(row("requirements")).toContainText("Never changed");
    }
    await shot(page, testInfo, "switches-listed");

    await click(main.getByRole("link", { name: /^Audit log/ }));
    await expect(page).toHaveURL(new RegExp(`${at("audit-log")}$`));
    await expectSwitchPage(page, "Audit log");
  });
});

test("Confirm the system admin turns a switch on for the Testers and whoever holds VP Service, and the page says how many people see it", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const t = tag();
  const title = `VP Service ${t}`;
  const vp = await makeHolder(seedGroups.service.id, title);
  const tester = await makeHolder(TESTERS_GROUP_ID, `Trial ${tag()}`);
  await clearSwitch("requirements");

  await asSystemAdmin(page, async () => {
    await page.goto(at("requirements"));
    await expectSwitchPage(page, "Requirements");
    await click(radio(page, "Some people"));
    // The Testers group is already chosen the first time.
    await expect(
      page.getByRole("button", { name: "Remove Testers" }),
    ).toBeVisible();
    await pick(page, page.getByRole("combobox"), t, new RegExp(title));
    await expect(
      page.getByRole("button", { name: new RegExp(`^Remove ${title}`) }),
    ).toBeVisible();
    await shot(page, testInfo, "switch-some-people-chosen");
    await save(page);
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

    expect(await storedState("requirements")).toBe("some");
    const reached = await listReach(getDb(), "requirements");
    expect(reached).toContain(vp.id);
    expect(reached).toContain(tester.id);
    await page.reload();
    await expect(radio(page, "Some people")).toBeChecked();
    await expect(
      page.getByText(`${reached.length} people see it.`),
    ).toBeVisible();
    await expect(
      box(page, "Changes").getByRole("listitem").first(),
    ).toContainText("System admin turned it on for some people");
    await click(control(page, "See who"));
    await expect(dialog(page)).toContainText(vp.name);
    await expect(dialog(page)).toContainText(tester.name);
    await shot(page, testInfo, "switch-see-who");
  });
});

test("Confirm saving Some people with nobody chosen is refused and changes nothing", async ({
  page,
  context,
}, testInfo) => {
  await setSwitch("requirements", "off");
  await signInSwitchAdmin(context);
  await page.goto(at("requirements"));
  await click(radio(page, "Some people"));
  await click(page.getByRole("button", { name: "Remove Testers" }));
  await save(page);
  await expect(
    page.getByText(
      "Choose at least one person, group, position or account type.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "nobody-chosen");
  expect(await storedState("requirements")).toBe("off");
});

test("Confirm turning a switch on for everyone or off asks first and changes it only on confirming", async ({
  page,
  context,
}, testInfo) => {
  await setSwitch("audit-log", "off");
  await signInSwitchAdmin(context);
  await page.goto(at("audit-log"));

  const steps = [
    {
      pickIt: "Everyone",
      title: "Turn on Audit log for everyone?",
      body: "Every member sees it within a minute.",
      yes: "Turn on for everyone",
      before: "off",
      after: "everyone",
    },
    {
      pickIt: "Off",
      title: "Turn off Audit log?",
      body: "People stop seeing its pages within a minute. Nothing in it is deleted.",
      yes: "Turn off",
      before: "everyone",
      after: "off",
    },
  ] as const;

  for (const step of steps) {
    await click(radio(page, step.pickIt));
    await save(page);
    const ask = dialog(page);
    await expect(ask.getByRole("heading", { name: step.title })).toBeVisible();
    await expect(ask.getByText(step.body)).toBeVisible();
    await shot(page, testInfo, `confirm-${step.after}`);
    await click(ask.getByRole("button", { name: "Cancel" }));
    await expect(ask).toBeHidden();
    expect(await storedState("audit-log")).toBe(step.before);

    await save(page);
    await click(ask.getByRole("button", { name: step.yes }));
    await expect.poll(() => storedState("audit-log")).toBe(step.after);
    await expect(ask).toBeHidden();
  }
});

test("Confirm an admin finds no Feature switches until the system admin adds them, then can change switches until removed", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(90_000);
  await setSwitch("audit-log", "off");
  const theirs = await browser.newContext();
  try {
    const own = await theirs.newPage();
    await asSystemAdmin(page, async () => {
      const admin = await newPerson({ admin: true });
      // With the System page too, so the order in the Admin group shows.
      await getDb().$client.query(
        "insert into system_grants (member_id, permission) values ($1, 'see-the-system-page')",
        [admin.id],
      );
      await signIn(theirs, admin.email);

      // Before being added there is no menu item and no page for them.
      await own.goto("/");
      let menu = await openMenu(own);
      await expectNotInMenu(own, menu, [link("Feature switches")]);
      await expectRefused(own, LIST);
      await expectRefused(own, at("audit-log"));

      await page.goto("/system/admins");
      const who = box(page, BOX);
      await expect(
        who.getByText(
          "These admins find Feature switches in their Admin menu and can turn features still being built on or off.",
        ),
      ).toBeVisible();
      await expect(
        who.getByText("Only you can change feature switches."),
      ).toBeVisible();
      await pick(
        page,
        who.getByRole("combobox", { name: "Add an admin" }),
        admin.lastName,
        new RegExp(admin.lastName),
      );
      await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
      await expect(who).toContainText(admin.name);
      await shot(page, testInfo, "admin-added-to-switches");

      await own.goto("/");
      menu = await openMenu(own);
      await expectMenuOrder(own, menu, [
        heading("Admin"),
        link("System"),
        link("Feature switches"),
      ]);
      await click(menu.getByRole("link", { name: "Feature switches" }));
      await expectSwitchPage(own, "Feature switches");
      await click(
        own.getByRole("main").getByRole("link", { name: /^Audit log/ }),
      );
      await click(radio(own, "Everyone"));
      await save(own);
      await click(
        dialog(own).getByRole("button", { name: "Turn on for everyone" }),
      );
      await expect.poll(() => storedState("audit-log")).toBe("everyone");
      await checkAccessibility(own);
      await shot(own, testInfo, "granted-admin-changes-a-switch");

      await click(who.getByRole("button", { name: `Remove ${admin.name}` }));
      await expect(
        who.getByText("Only you can change feature switches."),
      ).toBeVisible();
      await own.goto("/");
      menu = await openMenu(own);
      await expectNotInMenu(own, menu, [link("Feature switches")]);
      await expectRefused(own, LIST);
    });
  } finally {
    await theirs.close();
  }
});

test("Confirm removing someone's admin role takes away their Feature switches", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(90_000);
  const theirs = await browser.newContext();
  try {
    const own = await theirs.newPage();
    await asSystemAdmin(page, async () => {
      const admin = await signInSwitchAdmin(theirs);
      await own.goto(LIST);
      await expectSwitchPage(own, "Feature switches");

      await page.goto("/system/admins");
      await expect(box(page, BOX)).toContainText(admin.name);
      await click(page.getByRole("button", { name: `More for ${admin.name}` }));
      await click(page.getByRole("menuitem", { name: "Remove admin role…" }));
      await click(
        dialog(page).getByRole("button", { name: "Remove admin role" }),
      );
      await expect(dialog(page)).toBeHidden();
      await expect(box(page, BOX)).not.toContainText(admin.name);
      await shot(page, testInfo, "admin-role-removed");

      await expectRefused(own, LIST);
      await own.goto("/");
      const menu = await openMenu(own);
      await expectNotInMenu(own, menu, [link("Feature switches")]);
    });
  } finally {
    await theirs.close();
  }
});

test("Confirm the Permissions page doesn't offer Change feature switches, even to an admin who has it", async ({
  page,
  context,
}, testInfo) => {
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await expectSwitchPage(page, "Feature switches");

  await page.goto("/permissions");
  await click(page.getByRole("main").getByRole("button", { name: "New role" }));
  await expect(
    page.getByRole("checkbox", { name: /^Edit all calendars/ }),
  ).toBeVisible();
  await expect(page.getByText(/Change feature switches/i)).toHaveCount(0);
  await shot(page, testInfo, "permissions-without-switches");
});

/**
 * Changes a switch as a developer's command does, one state after another, and
 * gives each entry its own time a second after the last, all in the past. The
 * page lists entries by time and then by a random id, so two written in the
 * same millisecond would come out in either order. The switch's earlier entries
 * are removed first, so the ones left from an earlier run (an admin's, written
 * at the real time, would sort above these) can't change the order on screen.
 */
async function developerChanges(name: string, states: string[]) {
  await getDb().$client.query(
    "delete from audit_log where record_type = 'feature-switch' and record_id = $1",
    [name],
  );
  const first = Date.now() - 60_000;
  for (const [i, state] of states.entries()) {
    const since = new Date();
    await changeSwitch(getDb(), name, state, []);
    // The earlier entries are already in the past, so the one just written is
    // the only one at or after `since`.
    await getDb().$client.query(
      "update audit_log set at = $3 where record_type = 'feature-switch' and record_id = $1 and at >= $2",
      [name, since, new Date(first + i * 1000)],
    );
  }
}

test("Confirm a switch's Changes box lists every change, newest first, with who made it", async ({
  page,
  context,
}, testInfo) => {
  await developerChanges(
    "backup-overdue-email",
    Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? "everyone" : "off")),
  );
  const admin = await signInSwitchAdmin(context);
  await page.goto(at("backup-overdue-email"));
  await click(radio(page, "Some people"));
  await save(page);
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await page.reload();

  const rows = box(page, "Changes")
    .getByRole("listitem")
    .filter({ hasText: "turned it" });
  await expect(rows).toHaveCount(10);
  await expect(rows.nth(0)).toContainText(
    `${admin.name} turned it on for some people (Testers).`,
  );
  await expect(rows.nth(0)).toContainText(
    /[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d\d\s[AP]M/,
  );
  await expect(rows.nth(1)).toContainText("A developer turned it off.");
  await expect(rows.nth(2)).toContainText(
    "A developer turned it on for everyone.",
  );
  await shot(page, testInfo, "switch-changes");

  await click(page.getByRole("button", { name: "Show more" }));
  await expect.poll(() => rows.count()).toBeGreaterThan(10);
});

test("Confirm a switch on for everyone for 14 days says a developer can now take it out of HQ", async ({
  page,
  context,
}, testInfo) => {
  const ready =
    /On for everyone since [A-Z][a-z]{2} \d{1,2}\. A developer can now take this switch out of HQ\./;
  await setSwitch("audit-log", "everyone", { daysAgo: 14.1 });
  await setSwitch("notifications", "everyone", { daysAgo: 13 });
  await signInSwitchAdmin(context);

  await page.goto(at("audit-log"));
  await expect(page.getByText(ready)).toBeVisible();
  await shot(page, testInfo, "ready-to-come-out");

  await page.goto(at("notifications"));
  await expectSwitchPage(page, "Notifications");
  await expect(page.getByText(ready)).toHaveCount(0);
});

test("Confirm a save the server refuses shows the error toast and keeps what was chosen", async ({
  page,
  context,
}, testInfo) => {
  await setSwitch("audit-log", "everyone");
  const admin = await signInSwitchAdmin(context);
  await page.goto(at("audit-log"));
  await click(radio(page, "Off"));
  // Taken away while the page is open, so the server refuses the save.
  await dropSwitchGrant(admin.id);
  await save(page);
  await click(dialog(page).getByRole("button", { name: "Turn off" }));
  await expect(
    page.getByText("Couldn't change Audit log. Try again."),
  ).toBeVisible();
  await expect(radio(page, "Off")).toBeChecked();
  expect(await storedState("audit-log")).toBe("everyone");
  await shot(page, testInfo, "save-failed");
});

// What each switch covers, in the words members see on screen.
const COVERS: Record<string, string> = {
  "audit-log": "The Audit log page: every change, who made it and when",
  "backup-overdue-email":
    "The email to the system admin and the advisor when a backup is late",
  "bug-reports": "Report a bug in the menu, which posts a public GitHub issue",
  "calendar-reading":
    "Connecting a Google Calendar, your own events on the calendar, and Free time",
  "chapter-setup":
    "The setup checklist, and the chapter's name, time zone, logo, color and menu",
  "force-password-reset":
    "Making a member choose a new password at their next sign-in",
  "two-step-sign-in":
    "The two-step sign-in rules, setting it up, and the code at sign-in",
  "google-sign-in":
    "Signing in with Google, and connecting a Google account in Settings",
  "family-tree": "The family tree, families, and bigs and littles on profiles",
  "graduation-order":
    "The graduation order, and graduating members from Membership",
  "groups-and-positions":
    "Groups, their positions, and who holds each one each term",
  "member-timeline":
    "The timeline on a member's profile, and officers' private notes",
  notifications:
    "The bell, the Notifications page, and the notifications HQ sends",
  invitations:
    "Inviting by email, importing a spreadsheet, and accepting an invitation",
  roster: "The Members page, profiles, and the chapter's profile fields",
  "roles-and-grants":
    "Permissions: roles, and giving them to people for a term",
  requirements: "Manage requirements: what members owe each term",
};

test("Confirm each feature switch says what it covers in members' words", async ({
  page,
  context,
}, testInfo) => {
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await expectSwitchPage(page, "Feature switches");
  const main = page.getByRole("main");
  for (const [name, covers] of Object.entries(COVERS)) {
    const feature = FEATURES.find((f) => f.name === name);
    expect(feature, `${name} has a switch`).toBeTruthy();
    const row = main
      .getByRole(isPhone(page) ? "link" : "row")
      .filter({ has: page.getByText(feature!.label, { exact: true }) });
    await expect(row).toHaveCount(1);
    await expect
      .soft(row.getByText(covers, { exact: true }), name)
      .toBeVisible({ timeout: 1_000 });
  }
  await shot(page, testInfo, "switch-descriptions");
});

test("Confirm the picker's placeholder shows in full on a 320px phone", async ({
  page,
  context,
}, testInfo) => {
  test.skip(!isPhone(page), "About the narrowest phone");
  await page.setViewportSize({ width: 320, height: 640 });
  await setSwitch("requirements", "some", { groupId: TESTERS_GROUP_ID });
  await signInSwitchAdmin(context);
  await page.goto(at("requirements"));

  const field = page.getByPlaceholder("Add who sees it", { exact: true });
  await expect(field).toBeVisible();
  const spare = await field.evaluate((el: HTMLInputElement) => {
    const style = getComputedStyle(el);
    const canvas = document.createElement("canvas").getContext("2d")!;
    canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return (
      el.clientWidth -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight) -
      canvas.measureText(el.placeholder).width
    );
  });
  expect(spare, "room left after the placeholder").toBeGreaterThanOrEqual(0);
  await shot(page, testInfo, "picker-placeholder-320");
});

test("Confirm the chosen switch admins run the box's full width while the search field stops at 640px", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones are narrower than the field's cap");
  await asSystemAdmin(page, async () => {
    const admin = await newPerson({ admin: true });
    await getDb().$client.query(
      "insert into system_grants (member_id, permission) values ($1, 'change-feature-switches')",
      [admin.id],
    );
    await page.goto("/system/admins");
    const who = box(page, BOX);
    const remove = who.getByRole("button", { name: `Remove ${admin.name}` });
    await expect(remove).toBeVisible();
    await shot(page, testInfo, "switch-admins-full-width");

    const outer = (await who.boundingBox())!;
    const row = who.getByRole("listitem").filter({
      has: page.getByRole("button", { name: `Remove ${admin.name}` }),
    });
    const inner = (await row.boundingBox())!;
    // The box's own 1px border is all that sits outside the row and its line.
    expect(inner.x - outer.x, "left edge").toBeLessThanOrEqual(1.5);
    expect(
      outer.x + outer.width - (inner.x + inner.width),
      "right edge",
    ).toBeLessThanOrEqual(1.5);
    await expect(row).toHaveCSS("border-top-width", "1px");
    const x = (await remove.boundingBox())!;
    expect(
      outer.x + outer.width - (x.x + x.width),
      "the x sits at the box's right edge",
    ).toBeLessThanOrEqual(17);
    const field = (await who
      .getByRole("combobox", { name: "Add an admin" })
      .boundingBox())!;
    expect(field.width).toBeCloseTo(640, 0);
  });
});
