// The Feature switches page: every feature on one list at
// /system/feature-switches, changed together and saved once, by system admins
// only. The server side is in
// feature-switches-page.test.ts. These change the switches' stored rows, which
// the whole chapter shares, so this file runs apart from all other specs.
import type { Page } from "@playwright/test";
import { addDays } from "../../lib/term-dates.ts";
import { monthDay } from "../../lib/term-changes.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { getDb } from "../../server/db/index.ts";
import { seedPositions, seedTerms } from "../../server/db/seed.ts";
import { FEATURES } from "../../server/features/list.ts";
import { signIn } from "../support/auth";
import { checkAccessibility, expect } from "../support/test";
import {
  announcements,
  selectedCount,
  askToSave,
  auditCount,
  box,
  browserWouldAsk,
  bulk,
  clearAudit,
  clearSwitch,
  confirmSave,
  dialog,
  edgeOf,
  expectNotUnsaved,
  expectRefused,
  expectUnsaved,
  expectSwitchPage,
  labelOf,
  newPerson,
  openFeature,
  pick,
  pressRow,
  radio,
  rowOf,
  saveBar,
  saveButton,
  seedStates,
  selectBox,
  setSwitch,
  signInSwitchAdmin,
  storedState,
  test,
} from "./feature-switches-page-helpers";
import { back } from "./discard-helpers";
import { tag } from "./roster-helpers";
import { click, isPhone, openMenu, SEEDED, shot } from "./shell-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import { main, openLogs, searchBox } from "./system-logs-helpers";

const LIST = "/system/feature-switches";
const at = (name: string) => `${LIST}/${name}`;
const AREAS = [
  "Sign-in and accounts",
  "Members and roles",
  "Terms and requirements",
  "Events and calendars",
  "Money and the store",
  "News, messages and files",
  "Reports",
  "Running the app",
];
const AUDIT = labelOf("audit-log");
const NOTIFICATIONS = labelOf("notifications");
const ROSTER = labelOf("roster");
const TWO_STEP = labelOf("two-step-sign-in");
const notReady = FEATURES.find((f) => (f as { notReady?: string }).notReady) as
  { name: string; label: string; notReady: string } | undefined;
/** The usual starting point: Audit log, Notifications and Members are Off. */
const startOff = () =>
  seedStates((name) =>
    ["audit-log", "notifications", "roster"].includes(name)
      ? "off"
      : "everyone",
  );

test("Confirm the list shows every feature on one page, in a box for each area, with who sees each one", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(90_000);
  const stateAt = (i: number) =>
    i % 3 === 0 ? "off" : i % 3 === 1 ? "some" : "everyone";
  await seedStates((_, i) => stateAt(i));
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await expectSwitchPage(page, "Feature switches");

  let last = -1;
  for (const area of AREAS) {
    const title = page.getByRole("heading", { name: area });
    await expect(title, area).toBeVisible();
    const y = (await title.boundingBox())!.y;
    expect(y, `${area} comes after the one before`).toBeGreaterThan(last);
    last = y;
    await expect(
      page.getByRole("checkbox", { name: `Select every feature in ${area}` }),
    ).toBeVisible();
  }
  await expect(
    page.getByRole("checkbox", { name: /^Select (?!every feature)/ }),
  ).toHaveCount(FEATURES.length);
  for (const [i, f] of FEATURES.entries()) {
    const row = rowOf(page, f.label);
    await expect(row, f.name).toContainText(f.covers);
    await expect(row, f.name).toContainText(
      ["Off", "Some people", "Everyone"][i % 3]!,
    );
  }
  await shot(page, testInfo, "switches-one-page");
});

test("Confirm a new copy with every feature off says so, and the flash tells the system admin to start with Invitations and Roles and grants so the first admin can join, then Members, Events and Requirements", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(90_000);
  await seedStates(() => "off");
  await getDb().$client.query(
    "delete from audit_log where record_type = 'feature-switch'",
  );
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await expectSwitchPage(page, "Feature switches");
  const main = page.getByRole("main");
  await expect(
    main.getByText("Every feature is off in a new copy of the app."),
  ).toBeVisible();
  await expect(
    main.getByText(
      "Members see an almost empty app until you turn features on. Start with Invitations and Roles and grants, so the first admin can join, then Members, Events and Requirements.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "switches-new-copy");
});

const MEANS = {
  Off: "Its pages say “Page not found”. Nothing in it is deleted.",
  "Some people": "Only the people and groups you choose, to try it first.",
  Everyone: "Every member whose permissions allow it.",
} as const;

async function expectChoices(page: Page) {
  for (const choice of ["Off", "Some people", "Everyone"] as const) {
    await expect(radio(page, choice), choice).toBeVisible();
    await expect(
      page.getByText(MEANS[choice]).filter({ visible: true }),
      choice,
    ).toBeVisible();
  }
}

test("Confirm one feature and several are offered the same three choices in the same words, and nothing chosen shows what each choice means", async ({
  page,
  context,
}, testInfo) => {
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await expect(box(page, "Who sees the features now")).toHaveCount(0);

  if (isPhone(page)) {
    await openFeature(page, AUDIT);
    await expectSwitchPage(page, AUDIT);
    await expectChoices(page);
    await click(
      page
        .getByRole("banner")
        .getByRole("link", { name: "Feature switches", exact: true }),
    );
    await click(selectBox(page, AUDIT));
    await click(selectBox(page, NOTIFICATIONS));
    await click(
      page.getByRole("button", { name: "Change visibility", exact: true }),
    );
    await expect(
      dialog(page).getByRole("heading", { name: "2 features" }),
    ).toBeVisible();
    await expectChoices(page);
    await shot(page, testInfo, "same-choices-for-several");
    return;
  }

  const nothing = box(page, "Choose a feature");
  await expect(nothing).toBeVisible();
  await expect(nothing).toContainText(
    "Pick one from the list to change who has it and see its history. Tick several to change them together.",
  );
  for (const choice of Object.values(MEANS))
    await expect(nothing.getByText(choice)).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);

  await openFeature(page, AUDIT);
  await expect(box(page, AUDIT)).toBeVisible();
  await expectChoices(page);
  await click(selectBox(page, AUDIT));
  await click(selectBox(page, NOTIFICATIONS));
  await expect(box(page, "2 features")).toBeVisible();
  await expectChoices(page);
  await expect(page.getByRole("radio")).toHaveCount(3);
  await shot(page, testInfo, "same-choices-for-several");
});

test("Confirm while anything is ticked pressing a row ticks or unticks it, the rows lose their chevron and open mark, and Clear goes back to choosing one", async ({
  page,
  context,
}) => {
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  const chevron = (label: string) =>
    rowOf(page, label).locator("svg.lucide-chevron-right");
  const openMark = page.getByRole("main").locator("li [aria-current]");

  if (!isPhone(page)) {
    await expect(chevron(AUDIT)).toBeVisible();
    await openFeature(page, AUDIT);
    await expect(openMark).toHaveCount(1);
  }
  await click(selectBox(page, ROSTER));
  await expect(selectedCount(page, "1 selected")).toBeVisible();
  await expect(chevron(AUDIT)).not.toBeVisible();
  await expect(openMark).toHaveCount(0);

  await pressRow(page, NOTIFICATIONS);
  await expect(selectBox(page, NOTIFICATIONS)).toBeChecked();
  await expect(selectBox(page, ROSTER)).toBeChecked();
  await expect(selectedCount(page, "2 selected")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${LIST}$`));
  await expect(openMark).toHaveCount(0);

  await pressRow(page, NOTIFICATIONS);
  await expect(selectBox(page, NOTIFICATIONS)).not.toBeChecked();
  await expect(selectedCount(page, "1 selected")).toBeVisible();

  await click(page.getByRole("button", { name: "Clear", exact: true }));
  await expect(selectedCount(page, /\d+ selected/)).toHaveCount(0);
  if (!isPhone(page)) await expect(chevron(AUDIT)).toBeVisible();
  await pressRow(page, NOTIFICATIONS);
  if (isPhone(page))
    await expect(page).toHaveURL(new RegExp(at("notifications")));
  else await expect(box(page, NOTIFICATIONS)).toBeVisible();
});

test("Confirm ticking several features or a whole area shows how many are selected with Clear, and the bar has no button that turns them all on or off", async ({
  page,
  context,
}, testInfo) => {
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await expect(selectedCount(page, /\d+ selected/)).toHaveCount(0);

  await click(selectBox(page, AUDIT));
  await click(selectBox(page, NOTIFICATIONS));
  await expect(selectedCount(page, "2 selected")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Turn on for everyone", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Turn off", exact: true }),
  ).toHaveCount(0);
  if (isPhone(page))
    await expect(
      page.getByRole("button", { name: "Change visibility", exact: true }),
    ).toBeVisible();
  await click(page.getByRole("button", { name: "Clear", exact: true }));
  await expect(selectedCount(page, /\d+ selected/)).toHaveCount(0);
  await expect(selectBox(page, AUDIT)).not.toBeChecked();

  const inArea = (await box(page, "Reports").getByRole("checkbox").count()) - 1;
  await click(
    page.getByRole("checkbox", { name: "Select every feature in Reports" }),
  );
  await expect(selectedCount(page, `${inArea} selected`)).toBeVisible();
  await shot(page, testInfo, "area-ticked");
  await click(page.getByRole("checkbox", { name: "Clear selection" }));
  await expect(selectedCount(page, /\d+ selected/)).toHaveCount(0);
});

test("Confirm a change applies to nobody until saved, and Save stays in view in the sticky bar with the count not saved and Cancel, wherever the list is scrolled", async ({
  page,
  context,
}, testInfo) => {
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await expect(saveButton(page)).toHaveCount(0);
  await bulk(page, [AUDIT, NOTIFICATIONS], "Everyone");

  expect(await storedState("audit-log")).toBe("off");
  expect(await storedState("notifications")).toBe("off");
  await expect(saveBar(page)).toContainText(
    isPhone(page) ? "2 not saved" : "2 changes not saved",
  );
  await expect(
    page.getByRole("button", { name: "Save 2 changes", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeVisible();

  // The list is as long as the features there are, so the bar has to stay put
  // while the first and the last row take turns being on screen.
  for (const feature of [FEATURES[FEATURES.length - 1]!, FEATURES[0]!]) {
    await rowOf(page, feature.label).scrollIntoViewIfNeeded();
    await expect(saveButton(page)).toBeInViewport({ ratio: 1 });
    const at = (await saveButton(page).boundingBox())!;
    const window = page.viewportSize()!;
    expect(at.y, "Save is in the lower half of the window").toBeGreaterThan(
      window.height / 2,
    );
  }
  await shot(page, testInfo, "save-bar");

  await click(page.getByRole("button", { name: "Cancel", exact: true }));
  const ask = dialog(page);
  await expect(
    ask.getByRole("heading", { name: "Discard your changes?" }),
  ).toBeVisible();
  await expect(
    ask.getByText("2 changes to feature switches will be lost."),
  ).toBeVisible();
  await click(ask.getByRole("button", { name: "Keep editing" }));
  await expect(saveButton(page)).toBeVisible();
  await click(page.getByRole("button", { name: "Cancel", exact: true }));
  await click(ask.getByRole("button", { name: "Discard" }));
  await expect(page.getByText("Changes discarded.").first()).toBeVisible();
  await expect(announcements(page)).toContainText(
    "Changes discarded. Nothing to save.",
  );
  await expect(saveButton(page)).toHaveCount(0);
  await expectNotUnsaved(rowOf(page, AUDIT));
  expect(await storedState("audit-log")).toBe("off");
});

test("Confirm a changed feature is read out as not saved with its new and old value and marked by one bar on its row, each change is announced with the count, and setting it back clears both", async ({
  page,
  context,
}, testInfo) => {
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);

  await openFeature(page, AUDIT);
  await click(radio(page, "Everyone"));
  await expect(announcements(page)).toContainText(
    `${AUDIT} set to Everyone. Not saved. 1 change not saved.`,
  );
  // Away from the changed row, so neither the open mark nor a tick is on it.
  if (isPhone(page))
    await click(
      page
        .getByRole("banner")
        .getByRole("link", { name: "Feature switches", exact: true }),
    );
  else await openFeature(page, NOTIFICATIONS);
  const row = rowOf(page, AUDIT);
  await expectUnsaved(row, "Everyone", "Off");
  await expectNotUnsaved(rowOf(page, ROSTER));
  const marked = await edgeOf(page, row);
  const plain = await edgeOf(page, rowOf(page, ROSTER));
  expect(marked.equals(plain), "the changed row's edge carries the bar").toBe(
    false,
  );
  await shot(page, testInfo, "row-not-saved");

  await openFeature(page, AUDIT);
  await click(radio(page, "Off"));
  await expect(announcements(page)).toContainText(
    `${AUDIT} is back to Off. Nothing to save.`,
  );
  if (isPhone(page))
    await click(
      page
        .getByRole("banner")
        .getByRole("link", { name: "Feature switches", exact: true }),
    );
  await expectNotUnsaved(rowOf(page, AUDIT));
  await expect(saveButton(page)).toHaveCount(0);

  await bulk(page, [AUDIT, NOTIFICATIONS, ROSTER], "Everyone");
  await expect(announcements(page)).toContainText(
    "3 features set to Everyone. Not saved. 3 changes not saved.",
  );
  await expectUnsaved(rowOf(page, NOTIFICATIONS), "Everyone", "Off");
  await click(page.getByRole("checkbox", { name: "Clear selection" }));
  await openFeature(page, AUDIT);
  await click(radio(page, "Off"));
  await expect(announcements(page)).toContainText(
    `${AUDIT} is back to Off. 2 changes not saved.`,
  );
});

test("Confirm Save asks once naming every feature being changed, one confirmation saves them all, and the list stays up to date", async ({
  page,
  context,
}, testInfo) => {
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await bulk(page, [AUDIT, NOTIFICATIONS], "Everyone");
  await bulk(page, [TWO_STEP], "Off");

  const ask = await askToSave(page);
  await expect(
    ask.getByRole("heading", { name: "Save these 3 changes?" }),
  ).toBeVisible();
  await expect(ask).toContainText(`${AUDIT}: Off to Everyone`);
  await expect(ask).toContainText(`${NOTIFICATIONS}: Off to Everyone`);
  await expect(ask).toContainText(`${TWO_STEP}: Everyone to Off`);
  await shot(page, testInfo, "save-question");
  await click(ask.getByRole("button", { name: "Cancel" }));
  expect(await storedState("audit-log")).toBe("off");

  await askToSave(page);
  await confirmSave(page);
  await expect(page).toHaveURL(new RegExp(`${LIST}$`));
  await expect(
    page.getByText("Saved 3 changes. They reach members within a minute."),
  ).toBeVisible();
  expect(await storedState("audit-log")).toBe("everyone");
  expect(await storedState("notifications")).toBe("everyone");
  expect(await storedState("two-step-sign-in")).toBe("off");
  await expect(saveButton(page)).toHaveCount(0);
  await expectNotUnsaved(rowOf(page, AUDIT));
  await expect(rowOf(page, AUDIT)).toContainText("Everyone");
  await checkAccessibility(page);
  await shot(page, testInfo, "saved-together");
});

test("Confirm several features saved together each get their own audit log entry", async ({
  page,
  context,
}) => {
  await startOff();
  const before = {
    audit: await auditCount("audit-log"),
    notifications: await auditCount("notifications"),
    roster: await auditCount("roster"),
  };
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await bulk(page, [AUDIT, NOTIFICATIONS, ROSTER], "Everyone");
  await askToSave(page);
  await confirmSave(page);
  await expect.poll(() => auditCount("audit-log")).toBe(before.audit + 1);
  expect(await auditCount("notifications")).toBe(before.notifications + 1);
  expect(await auditCount("roster")).toBe(before.roster + 1);
});

test.describe("a save that fails", () => {
  // The save is held back, so the service worker must not have the page.
  test.use({ serviceWorkers: "block" });

  test("Confirm when the save fails none change and the dialog says nothing was saved, with every change still there to save again", async ({
    page,
    context,
  }, testInfo) => {
    await startOff();
    await signInSwitchAdmin(context);
    await page.goto(LIST);
    await bulk(page, [AUDIT, NOTIFICATIONS], "Everyone");
    await askToSave(page);
    await page.route(`**${LIST}`, (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 500, body: "" })
        : route.continue(),
    );
    await click(dialog(page).getByRole("button", { name: "Save 2 changes" }));
    const failed = dialog(page);
    await expect(
      failed.getByRole("heading", { name: "Nothing was saved" }),
    ).toBeVisible();
    await expect(failed).toContainText("2 changes");
    await expect(
      failed.getByRole("button", { name: "Try again" }),
    ).toBeVisible();
    expect(await storedState("audit-log")).toBe("off");
    expect(await storedState("notifications")).toBe("off");
    await click(failed.getByRole("button", { name: "Close" }));
    await expectUnsaved(rowOf(page, AUDIT), "Everyone", "Off");
    await expect(
      page.getByRole("button", { name: "Save 2 changes", exact: true }),
    ).toBeVisible();
    await shot(page, testInfo, "nothing-saved");
  });
});

test("Confirm a switch saved the way it already was gets no history line, and one never changed gets none", async ({
  page,
  context,
}) => {
  await seedStates(() => "everyone");
  await clearSwitch("audit-log");
  await clearAudit("audit-log");
  await signInSwitchAdmin(context);
  const before = await auditCount("audit-log");
  await page.goto(LIST);
  // A switch never changed is at Everyone here: turning it on for everyone is no change.
  await bulk(page, [AUDIT], "Everyone");
  await expect(saveButton(page)).toHaveCount(0);
  expect(await auditCount("audit-log")).toBe(before);

  // Changed and put back before saving is no change either.
  await bulk(page, [ROSTER], "Off");
  await bulk(page, [ROSTER], "Everyone");
  await expect(saveButton(page)).toHaveCount(0);

  await openFeature(page, AUDIT);
  await expect(box(page, "History")).toContainText("Not changed yet.");
});

test("Confirm leaving by the menu, Back or a reload with unsaved changes warns, and staying keeps every change", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  await startOff();
  await asSystemAdmin(page, async () => {
    const menu = await openMenu(page);
    await click(menu.getByRole("link", { name: "Feature switches" }));
    await expectSwitchPage(page, "Feature switches");
    await bulk(page, [AUDIT, NOTIFICATIONS], "Everyone");
    expect(await browserWouldAsk(page)).toBe(true);

    const again = await openMenu(page);
    await click(again.getByRole("link", { name: "System", exact: true }));
    const ask = dialog(page);
    await expect(
      ask.getByRole("heading", { name: "Discard your changes?" }),
    ).toBeVisible();
    await expect(
      ask.getByText("2 changes to feature switches will be lost."),
    ).toBeVisible();
    await shot(page, testInfo, "leave-without-saving");
    await click(ask.getByRole("button", { name: "Keep editing" }));
    await expect(page).toHaveURL(new RegExp(`${LIST}$`));
    await expectUnsaved(rowOf(page, AUDIT), ".+", ".+");
    await expectUnsaved(rowOf(page, NOTIFICATIONS), ".+", ".+");

    await back(page);
    await expect(
      dialog(page).getByRole("heading", { name: "Discard your changes?" }),
    ).toBeVisible();
    await click(dialog(page).getByRole("button", { name: "Keep editing" }));
    await expect(page).toHaveURL(new RegExp(`${LIST}$`));
    await expectUnsaved(rowOf(page, AUDIT), ".+", ".+");

    // Leaving for good discards them.
    const last = await openMenu(page);
    await click(last.getByRole("link", { name: "System", exact: true }));
    await click(dialog(page).getByRole("button", { name: "Discard" }));
    await expect(page).toHaveURL(/\/system$/);
    expect(await storedState("audit-log")).toBe("off");
  });
});

test("Confirm nothing is asked when leaving with nothing changed or just after saving", async ({
  page,
}) => {
  await startOff();
  await asSystemAdmin(page, async () => {
    const menu = await openMenu(page);
    await click(menu.getByRole("link", { name: "Feature switches" }));
    await expectSwitchPage(page, "Feature switches");
    expect(await browserWouldAsk(page)).toBe(false);

    await bulk(page, [AUDIT], "Everyone");
    await askToSave(page);
    await confirmSave(page);
    expect(await browserWouldAsk(page)).toBe(false);
    const again = await openMenu(page);
    await click(again.getByRole("link", { name: "System", exact: true }));
    await expect(page).toHaveURL(/\/system$/);
    await expect(dialog(page)).toHaveCount(0);
  });
});

test("Confirm choosing another feature, or moving between the list and a feature's own page, keeps every change and asks nothing", async ({
  page,
  context,
}, testInfo) => {
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await bulk(page, [AUDIT], "Everyone");

  await openFeature(page, NOTIFICATIONS);
  if (isPhone(page)) {
    await expect(page).toHaveURL(new RegExp(at("notifications")));
    await click(radio(page, "Everyone"));
    await click(
      page
        .getByRole("banner")
        .getByRole("link", { name: "Feature switches", exact: true }),
    );
    await expectSwitchPage(page, "Feature switches");
  } else {
    await expect(box(page, NOTIFICATIONS)).toBeVisible();
    await click(radio(page, "Everyone"));
    await openFeature(page, ROSTER);
    await expect(box(page, ROSTER)).toBeVisible();
  }
  await expect(dialog(page)).toHaveCount(0);
  await expectUnsaved(rowOf(page, AUDIT), ".+", ".+");
  await expectUnsaved(rowOf(page, NOTIFICATIONS), ".+", ".+");
  await expect(
    page.getByRole("button", { name: "Save 2 changes" }),
  ).toBeVisible();
  await shot(page, testInfo, "changes-kept-between-views");
});

test("Confirm on a computer pressing a feature shows its details beside the list, with who has it, choosing people and History, and choosing another replaces them", async ({
  page,
  context,
}, testInfo) => {
  test.skip(isPhone(page), "Phones open the feature's own page");
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await openFeature(page, AUDIT);

  const detail = box(page, AUDIT);
  await expect(detail).toBeVisible();
  await expect(box(page, "Choose a feature")).toHaveCount(0);
  await expect(selectBox(page, ROSTER)).toBeVisible();
  await expectChoices(page);
  await expect(radio(page, "Off")).toBeChecked();
  await expect(box(page, "History")).toBeVisible();

  await click(radio(page, "Some people"));
  await expect(
    page.getByRole("button", { name: "Remove Testers" }),
  ).toBeVisible();
  await expect(page.getByPlaceholder("Add a person or group")).toBeVisible();
  await expectUnsaved(rowOf(page, AUDIT), "Some people", "Off");
  await shot(page, testInfo, "feature-chosen");

  await openFeature(page, NOTIFICATIONS);
  await expect(box(page, NOTIFICATIONS)).toBeVisible();
  await expect(box(page, AUDIT)).toHaveCount(0);
  // There is nothing behind a chosen feature to close back to.
  await expect(
    page.getByRole("button", { name: "Close, and show the totals" }),
  ).toHaveCount(0);
});

test("Confirm on a phone pressing a feature opens its own page, and ticking several still works from the list", async ({
  page,
  context,
}, testInfo) => {
  test.skip(!isPhone(page), "Computers show the details beside the list");
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await openFeature(page, AUDIT);
  await expect(page).toHaveURL(new RegExp(`${at("audit-log")}$`));
  await expectSwitchPage(page, AUDIT);
  await expect(box(page, "History")).toBeVisible();
  await click(radio(page, "Everyone"));
  await expect(saveButton(page)).toBeVisible();
  await shot(page, testInfo, "feature-own-page");
  await click(
    page
      .getByRole("banner")
      .getByRole("link", { name: "Feature switches", exact: true }),
  );
  await bulk(page, [NOTIFICATIONS], "Everyone");
  await expect(
    page.getByRole("button", { name: "Save 2 changes" }),
  ).toBeVisible();
});

test("Confirm an old address for one switch still opens it: the list with that feature chosen on a computer, the feature's own page on a phone", async ({
  page,
  context,
}) => {
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(at("audit-log"));
  if (isPhone(page)) {
    await expectSwitchPage(page, AUDIT);
  } else {
    await expectSwitchPage(page, "Feature switches");
    await expect(box(page, AUDIT)).toBeVisible();
    await expect(radio(page, "Off")).toBeChecked();
    await expect(selectBox(page, ROSTER)).toBeVisible();
  }
  await expectRefused(page, at("not-a-feature"));
});

test("Confirm each feature's history lists its saved changes, with who made them", async ({
  page,
  context,
}, testInfo) => {
  await startOff();
  const admin = await signInSwitchAdmin(context);
  await page.goto(LIST);
  await bulk(page, [AUDIT], "Everyone");
  await askToSave(page);
  await confirmSave(page);
  await openFeature(page, AUDIT);
  const history = box(page, "History");
  await expect(history).toContainText(
    `${admin.fullName}, system admin, turned it on for everyone`,
  );
  await expect(history).toContainText(
    /[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d\d\s[AP]M/,
  );
  await shot(page, testInfo, "feature-history");
});

test("Confirm a search and the filters show only the matching features with their counts, and what was ticked stays ticked with how many are not shown", async ({
  page,
  context,
}, testInfo) => {
  await seedStates((name) =>
    name === "audit-log" ? "off" : name === "roster" ? "some" : "everyone",
  );
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  const search = page
    .getByRole("searchbox", { name: "Search features" })
    .or(page.getByRole("textbox", { name: "Search features" }));
  await click(selectBox(page, AUDIT));
  await click(selectBox(page, NOTIFICATIONS));

  if (isPhone(page)) {
    await expect(
      page.getByRole("button", { name: /^Show: All \(\d+\)/ }),
    ).toBeVisible();
  } else {
    const everyone = FEATURES.length - 2;
    await expect(
      page.getByRole("tab", { name: `All ${FEATURES.length}` }),
    ).toBeVisible();
    await expect(page.getByRole("tab", { name: "Off 1" })).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "Some people 1" }),
    ).toBeVisible();
    await expect(
      page.getByRole("tab", { name: `Everyone ${everyone}` }),
    ).toBeVisible();
    await click(page.getByRole("tab", { name: "Off 1" }));
    await expect(
      page.getByRole("checkbox", { name: /^Select (?!every feature)/ }),
    ).toHaveCount(1);
    await expect(selectBox(page, AUDIT)).toBeChecked();
    await expect(page.getByText("1 not shown")).toBeVisible();
    await click(
      page.getByRole("tab", { name: new RegExp(`^All ${FEATURES.length}`) }),
    );
  }
  await click(search);
  await page.keyboard.type(NOTIFICATIONS);
  await expect(selectBox(page, NOTIFICATIONS)).toBeVisible();
  await expect(selectBox(page, ROSTER)).toHaveCount(0);
  await expect(selectBox(page, NOTIFICATIONS)).toBeChecked();
  await expect(page.getByText("1 not shown")).toBeVisible();
  await expect(selectedCount(page, "2 selected")).toBeVisible();
  await shot(page, testInfo, "search-keeps-ticks");

  await search.fill("zzzz nothing like this");
  await expect(page.getByText("No features match")).toBeVisible();
  await expect(page.getByText("Try another word, or show All.")).toBeVisible();
});

test("Confirm a feature that isn't ready says why, can't be set to Some people or Everyone, and Turn on for everyone skips it and says so", async ({
  page,
  context,
}, testInfo) => {
  expect(notReady, "a switch marked not ready in the code").toBeTruthy();
  const stuck = notReady!;
  await seedStates((name) => (name === "audit-log" ? "off" : "everyone"));
  await setSwitch(stuck.name, "off");
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await expect(rowOf(page, stuck.label)).toContainText(
    `Not ready: ${stuck.notReady}`,
  );

  await bulk(page, [stuck.label, AUDIT], "Everyone");
  await expect(
    page.getByText(`${stuck.label} isn't ready, so it stays Off.`).first(),
  ).toBeVisible();
  await expect(announcements(page)).toContainText(
    `${stuck.label} isn't ready, so it stays Off.`,
  );
  await expectUnsaved(rowOf(page, AUDIT), ".+", ".+");
  await expectNotUnsaved(rowOf(page, stuck.label));
  await expect(page.getByRole("button", { name: "Save change" })).toBeVisible();
  await shot(page, testInfo, "not-ready-skipped");
  await askToSave(page);
  await confirmSave(page);
  expect(await storedState("audit-log")).toBe("everyone");
  expect(await storedState(stuck.name)).toBe("off");

  await openFeature(page, stuck.label);
  await expect(radio(page, "Some people")).toBeDisabled();
  await expect(radio(page, "Everyone")).toBeDisabled();
  await expect(radio(page, "Off")).toBeEnabled();
});

test("Confirm Some people with nobody chosen can't be saved, the question says so, and the other changes save while it stays not saved", async ({
  page,
  context,
}, testInfo) => {
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await bulk(page, [NOTIFICATIONS, ROSTER], "Everyone");
  await openFeature(page, AUDIT);
  await click(radio(page, "Some people"));
  await click(page.getByRole("button", { name: "Remove Testers" }));
  await expect(
    page.getByText(
      "Choose at least one person, group, position or account type.",
    ),
  ).toBeVisible();
  if (isPhone(page)) {
    await click(
      page
        .getByRole("banner")
        .getByRole("link", { name: "Feature switches", exact: true }),
    );
  }
  await expect(rowOf(page, AUDIT)).toContainText("Nobody chosen");
  await expectUnsaved(rowOf(page, AUDIT), ".+", ".+");

  await click(saveButton(page));
  const ask = dialog(page);
  await expect(ask).toContainText(
    `${AUDIT} can't be saved yet: choose at least one person for it, or pick Off or Everyone.`,
  );
  await shot(page, testInfo, "nobody-chosen-question");
  await click(ask.getByRole("button", { name: "Save the other 2" }));
  await expect(ask).toBeHidden();
  expect(await storedState("notifications")).toBe("everyone");
  expect(await storedState("roster")).toBe("everyone");
  expect(await storedState("audit-log")).toBe("off");
  await expectUnsaved(rowOf(page, AUDIT), ".+", ".+");
  await expect(page.getByRole("button", { name: "Save change" })).toBeVisible();
});

test("Confirm the list, the choices and the save question work from the keyboard, and each change is announced", async ({
  page,
  context,
}) => {
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  const tickAudit = selectBox(page, AUDIT);
  await tickAudit.focus();
  await page.keyboard.press("Space");
  await expect(tickAudit).toBeChecked();
  await expect(announcements(page)).toContainText("1 selected");
  if (isPhone(page)) {
    await page
      .getByRole("button", { name: "Change visibility", exact: true })
      .focus();
    await page.keyboard.press("Enter");
  }
  await radio(page, "Everyone").focus();
  await page.keyboard.press("Space");
  if (isPhone(page)) {
    await dialog(page).getByRole("button", { name: "Done" }).focus();
    await page.keyboard.press("Enter");
  }
  await expect(announcements(page)).toContainText(
    `${AUDIT} set to Everyone. Not saved. 1 change not saved.`,
  );
  await expectUnsaved(rowOf(page, AUDIT), "Everyone", "Off");
  await saveButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(
    dialog(page).getByRole("heading", { name: "Save this change?" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  expect(await storedState("audit-log")).toBe("off");
});

test("Confirm choosing people for Some people with the picker shows who it reaches, and See who lists them", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The phone's sheet is its own flow");
  await startOff();
  const person = await newPerson();
  await asSystemAdmin(page, async () => {
    await page.goto(LIST);
    await openFeature(page, AUDIT);
    await click(radio(page, "Some people"));
    await pick(
      page,
      page.getByRole("combobox"),
      person.lastName,
      new RegExp(person.lastName),
    );
    await expect(
      page.getByRole("button", { name: new RegExp(`^Remove ${person.name}`) }),
    ).toBeVisible();
    await expect(page.getByText(/\d+ (person|people) see it\./)).toBeVisible();
    await askToSave(page);
    await confirmSave(page);
    expect(await storedState("audit-log")).toBe("some");
    await click(page.getByRole("button", { name: "See who" }));
    await expect(dialog(page)).toContainText(person.name);
    await shot(page, testInfo, "see-who");
  });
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
  "start-a-term":
    "Reviewing what carries over to a new term, starting it by itself, and the reminders",
  "groups-and-positions":
    "Groups, their positions, and who holds each one each term",
  "member-timeline":
    "The timeline on a member's profile, and officers' private notes",
  notifications:
    "The bell, the Notifications page, and the notifications the app sends",
  "push-notifications":
    "Notifications on a phone or computer, even while the app is closed",
  "google-calendars":
    "A public Google calendar for each requirement and chapter calendar, kept in step with the app's events",
  invitations:
    "Inviting by email, importing a spreadsheet, and accepting an invitation",
  roster: "The Members page, profiles, and the chapter's profile fields",
  "roles-and-grants":
    "Permissions: roles, and giving them to people for a term",
  requirements: "Manage requirements: what members owe each term",
};

test("Confirm each feature says what it covers in members' words", async ({
  page,
  context,
}, testInfo) => {
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await expectSwitchPage(page, "Feature switches");
  for (const [name, covers] of Object.entries(COVERS)) {
    const feature = FEATURES.find((f) => f.name === name);
    expect(feature, `${name} has a switch`).toBeTruthy();
    await expect
      .soft(
        rowOf(page, feature!.label).getByText(covers, { exact: true }),
        name,
      )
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
  await seedStates((name) => (name === "requirements" ? "some" : "off"));
  await signInSwitchAdmin(context);
  await page.goto(at("requirements"));

  const field = page.getByPlaceholder("Add a person or group", { exact: true });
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

test("Confirm the Permissions page doesn't offer Change feature switches, even to an admin", async ({
  page,
  context,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/permissions");
  await click(page.getByRole("main").getByRole("button", { name: "New role" }));
  await expect(
    page.getByRole("checkbox", { name: /^Edit all calendars/ }),
  ).toBeVisible();
  await expect(page.getByText(/Change feature switches/i)).toHaveCount(0);
  await shot(page, testInfo, "permissions-without-switches");
});

test.describe("turning on Start a new term with other switches", () => {
  const FALL = seedTerms.fall2026.id;
  const SPRING = seedTerms.spring2027.id;
  const SPRING_RECORDS = ["grants", "position_holders", "member_account_types"];
  const START = labelOf("start-a-term");

  const rows = async (sql: string, values: unknown[] = []) =>
    (await getDb().$client.query(sql, values)).rows as Record<
      string,
      unknown
    >[];

  let today = "";
  let saved: {
    terms: Record<string, unknown>[];
    records: Record<string, Record<string, unknown>[]>;
    starts: Record<string, unknown>[];
    jobs: Record<string, unknown>[];
  } | null = null;

  const setDays = (id: string, from: unknown, to: unknown) =>
    rows("update terms set starts_on = $2, ends_on = $3 where id = $1", [
      id,
      from,
      to,
    ]);
  const putBack = (table: string, list: Record<string, unknown>[]) =>
    rows(
      `insert into ${table} select * from jsonb_populate_recordset(null::${table}, $1::jsonb)`,
      [JSON.stringify(list)],
    );
  const emptySpring = async () => {
    for (const table of SPRING_RECORDS) {
      await rows(`delete from ${table} where term_id = $1`, [SPRING]);
    }
  };
  const startRecords = () =>
    rows(
      `select term_id as id, left_alone_because as because
         from term_starts where settled_at is not null`,
    );

  test.beforeEach(async () => {
    today = chapterToday((await getChapterSettings(getDb())).timeZone);
    await rows("delete from chapter_settings where name = 'lastTerm'");
    const records: Record<string, Record<string, unknown>[]> = {};
    for (const table of SPRING_RECORDS) {
      records[table] = await rows(`select * from ${table} where term_id = $1`, [
        SPRING,
      ]);
    }
    saved = {
      terms: await rows(
        `select id, starts_on::text as "from", ends_on::text as "to"
           from terms where id in ($1, $2) order by id = $1`,
        [FALL, SPRING],
      ),
      records,
      starts: await rows("select * from term_starts"),
      jobs: await rows("select * from scheduled_job where kind = 'term-start'"),
    };
    await rows("delete from term_starts");
    // Fall 2026 is under way and ends soon; Spring 2027 is well ahead.
    await setDays(SPRING, addDays(today, 60), addDays(today, 160));
    await rows("update terms set ends_on = $2 where id = $1", [
      FALL,
      addDays(today, 3),
    ]);
    await seedStates((name) =>
      name === "start-a-term" || name === "audit-log" ? "off" : "everyone",
    );
  });

  test.afterEach(async () => {
    if (!saved) return;
    await rows("delete from chapter_settings where name = 'lastTerm'");
    await rows("delete from scheduled_job where kind = 'term-start'");
    await rows("delete from term_starts");
    await emptySpring();
    for (const t of saved.terms) await setDays(t.id as string, t.from, t.to);
    for (const table of SPRING_RECORDS) {
      await putBack(table, saved.records[table]!);
    }
    await putBack("term_starts", saved.starts);
    await putBack("scheduled_job", saved.jobs);
    saved = null;
  });

  const tickSpring = (within: ReturnType<typeof dialog>) =>
    within.getByRole("checkbox", { name: "Carry over into Spring 2027" });

  test("Confirm Start a new term ticked with others still asks which terms carry over, and saves them all", async ({
    page,
    context,
  }, testInfo) => {
    // Two officers named early in Spring 2027, which the question says it keeps.
    await emptySpring();
    for (const position of [seedPositions.president, seedPositions.treasurer]) {
      await rows(
        `insert into position_holders (position_id, member_id, term_id)
           select position_id, member_id, $1 from position_holders
            where term_id = $2 and position_id = $3 limit 1`,
        [SPRING, FALL, position.id],
      );
    }
    await signInSwitchAdmin(context);
    await page.goto(LIST);
    await bulk(page, [START, AUDIT], "Everyone");
    const ask = await askToSave(page);
    await expect(
      ask.getByRole("heading", { name: "Save these 2 changes?" }),
    ).toBeVisible();
    await expect(ask).toContainText("Start a new term: your terms");
    await expect(tickSpring(ask)).toBeChecked();
    await expect(ask).toContainText("Keeps the 2 people already named.");
    await expect(ask).toContainText("Left as it is: it's under way");
    await shot(page, testInfo, "start-a-term-with-others");

    await confirmSave(page);
    expect(await storedState("start-a-term")).toBe("everyone");
    expect(await storedState("audit-log")).toBe("everyone");
    expect(await startRecords()).toContainEqual({ id: SPRING, because: null });
    expect(await startRecords()).toContainEqual({
      id: FALL,
      because: "under-way",
    });
  });

  test("Confirm a term unticked in the question is left alone, and the history says no terms were carried over", async ({
    page,
    context,
  }) => {
    await emptySpring();
    await signInSwitchAdmin(context);
    await page.goto(LIST);
    await bulk(page, [START, AUDIT], "Everyone");
    const ask = await askToSave(page);
    await click(tickSpring(ask));
    await expect(tickSpring(ask)).not.toBeChecked();
    await expect(ask).toContainText(
      `It starts on ${monthDay(addDays(today, 60))} with only what's been set up by hand.`,
    );
    await confirmSave(page);
    expect(await startRecords()).toContainEqual({
      id: SPRING,
      because: "chosen",
    });
    await openFeature(page, START);
    await expect(box(page, "History")).toContainText(
      "turned it on for everyone, carrying over no terms",
    );
  });

  test("Confirm terms that change while the question is open are shown again and nothing is saved", async ({
    page,
    context,
  }, testInfo) => {
    await signInSwitchAdmin(context);
    await page.goto(LIST);
    await bulk(page, [START, AUDIT], "Everyone");
    const ask = await askToSave(page);
    await click(tickSpring(ask));
    const later = `Later ${tag()}`;
    await rows(
      "insert into terms (name, starts_on, ends_on) values ($1, $2, $3)",
      [later, addDays(today, 200), addDays(today, 210)],
    );
    try {
      await click(ask.getByRole("button", { name: /^Save \d+ changes$/ }));
      const alert = ask.getByRole("alert");
      await expect(alert).toContainText(
        "The terms changed while you had this open, so nothing was saved.",
      );
      await expect(alert).toBeFocused();
      await expect(
        ask.getByRole("checkbox", { name: `Carry over into ${later}` }),
      ).toBeChecked();
      expect(await storedState("start-a-term")).toBe("off");
      expect(await storedState("audit-log")).toBe("off");
      await shot(page, testInfo, "start-a-term-terms-changed");
    } finally {
      await rows("delete from terms where name = $1", [later]);
    }
  });
});

test("Confirm a feature switch row's checkbox can be hit on a phone: at least 24 by 24 pixels", async ({
  page,
  context,
}, testInfo) => {
  test.skip(!isPhone(page), "Phone rules");
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  const boxes = page.getByRole("checkbox", { name: /^Select / });
  await expect(boxes.first()).toBeVisible();
  const sizes = await boxes.evaluateAll((all) =>
    all.map((el) => {
      const { width, height } = el.getBoundingClientRect();
      return { name: el.getAttribute("aria-label"), width, height };
    }),
  );
  expect(sizes.length).toBeGreaterThan(10);
  for (const s of sizes) {
    expect(s.width, `${s.name} is wide enough`).toBeGreaterThanOrEqual(24);
    expect(s.height, `${s.name} is tall enough`).toBeGreaterThanOrEqual(24);
  }
  await shot(page, testInfo, "switch-checkboxes");
});

test(
  "Confirm after saving a change to a row that was scrolled to, the changed row is still in view",
  { tag: "@both" },
  async ({ page, context }, testInfo) => {
    await startOff();
    await signInSwitchAdmin(context);
    await page.goto(LIST);
    const lastRow = rowOf(page, FEATURES[FEATURES.length - 1]!.label);
    await lastRow.scrollIntoViewIfNeeded();
    await bulk(page, [FEATURES[FEATURES.length - 1]!.label], "Off");
    await askToSave(page);
    await confirmSave(page);
    await expect
      .poll(() => storedState(FEATURES[FEATURES.length - 1]!.name))
      .toBe("off");
    await expect(saveButton(page)).toHaveCount(0);
    // Let the page finish redrawing before looking at where it is scrolled.
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          ),
        ),
    );
    await expect(lastRow).toBeInViewport({ ratio: 1 });
    await shot(page, testInfo, "saved-row-in-view");
  },
);

test("Confirm the first change of a switch that is on by default says On for everyone to Off in Logs, never Off to Off", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(60_000);
  await seedStates(() => "everyone");
  await clearSwitch("notifications");
  await clearAudit("notifications");
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await bulk(page, [NOTIFICATIONS], "Off");
  await askToSave(page);
  await confirmSave(page);
  await expect.poll(() => auditCount("notifications")).toBe(1);

  await openLogs(page, "all");
  await searchBox(page).fill(NOTIFICATIONS);
  const entry = main(page)
    .getByRole("row")
    .or(main(page).getByRole("listitem"))
    .filter({ hasText: NOTIFICATIONS })
    .filter({ hasText: "On for everyone → Off" });
  await expect(entry).toHaveCount(1);
  await expect(main(page).getByText("Off → Off")).toHaveCount(0);
  await shot(page, testInfo, "logs-first-change");
});
