// The Feature switches page: every feature on one list at
// /system/feature-switches, changed together and saved once, for the system
// admin and for admins it gave "Change feature switches". The server side is in
// feature-switches-page.test.ts. These change the switches' stored rows, which
// the whole chapter shares, so this file runs apart from all other specs.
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
  dropSwitchGrant,
  expectRefused,
  expectSwitchPage,
  labelOf,
  newPerson,
  openFeature,
  pick,
  radio,
  rowOf,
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
import {
  click,
  expectMenuOrder,
  expectNotInMenu,
  heading,
  isPhone,
  link,
  openMenu,
  shot,
} from "./shell-helpers";
import { asSystemAdmin } from "./system-page-helpers";

const LIST = "/system/feature-switches";
const at = (name: string) => `${LIST}/${name}`;
const BOX = "Who can change feature switches";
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

test("Confirm the totals say who sees the features now, count only what is saved, and sit right of the list on a computer", async ({
  page,
  context,
}, testInfo) => {
  await seedStates((_, i) => (i < 3 ? "off" : i < 5 ? "some" : "everyone"));
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  const totals = box(page, "Who sees the features now");
  await expect(totals).toBeVisible();
  const read = async () => {
    const text = await totals.innerText();
    const n = (word: string) =>
      Number(new RegExp(`${word}\\s*(\\d+)`).exec(text)?.[1]);
    return {
      everyone: n("Everyone"),
      some: n("Some people"),
      off: n("Off"),
      all: n("All features"),
    };
  };
  const total = FEATURES.length;
  expect(await read()).toEqual({
    everyone: total - 5,
    some: 2,
    off: 3,
    all: total,
  });

  const where = (await totals.boundingBox())!;
  const first = (await rowOf(page, FEATURES[0]!.label).boundingBox())!;
  if (isPhone(page)) expect(where.y, "above the list").toBeLessThan(first.y);
  else
    expect(where.x, "right of the list").toBeGreaterThanOrEqual(
      first.x + first.width,
    );

  // Not saved yet, so nothing in the totals moves.
  await bulk(page, [FEATURES[3]!.label], "Turn off");
  expect((await read()).everyone).toBe(total - 5);
  expect((await read()).off).toBe(3);
  await shot(page, testInfo, "totals-saved-only");
});

test("Confirm ticking several features or a whole area shows how many are selected, with Turn on for everyone, Turn off and Clear", async ({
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
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Turn off", exact: true }),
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

test("Confirm changes from the bar change nothing for anyone until saved, and what is not saved is counted with Save and Cancel", async ({
  page,
  context,
}, testInfo) => {
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await bulk(page, [AUDIT, NOTIFICATIONS], "Turn on for everyone");

  expect(await storedState("audit-log")).toBe("off");
  expect(await storedState("notifications")).toBe("off");
  await expect(
    page.getByText(isPhone(page) ? /2 not saved/ : /Not saved/).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save 2 changes" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeVisible();
  if (!isPhone(page)) {
    const unsaved = box(page, "Not saved");
    await expect(unsaved).toContainText(AUDIT);
    await expect(unsaved).toContainText(NOTIFICATIONS);
    await expect(unsaved).toContainText("Off to Everyone");
  }
  await shot(page, testInfo, "changes-not-saved");

  await click(page.getByRole("button", { name: "Cancel", exact: true }));
  const ask = dialog(page);
  await expect(
    ask.getByRole("heading", { name: "Cancel these 2 changes?" }),
  ).toBeVisible();
  await expect(
    ask.getByText("Every feature goes back to who sees it now."),
  ).toBeVisible();
  await click(ask.getByRole("button", { name: "Keep editing" }));
  await expect(saveButton(page)).toBeVisible();
  await click(page.getByRole("button", { name: "Cancel", exact: true }));
  await click(ask.getByRole("button", { name: "Cancel changes" }));
  await expect(page.getByText("Changes cancelled.").first()).toBeVisible();
  await expect(saveButton(page)).toHaveCount(0);
  await expect(rowOf(page, AUDIT)).not.toContainText("Not saved");
  expect(await storedState("audit-log")).toBe("off");
});

test("Confirm a changed feature is marked Not saved with what it changes from and to, said aloud, and the mark goes when it is set back", async ({
  page,
  context,
}, testInfo) => {
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  const row = rowOf(page, AUDIT);
  await bulk(page, [AUDIT, NOTIFICATIONS, ROSTER], "Turn on for everyone");
  await expect(row).toContainText("Not saved");
  await expect(row).toContainText("Off to Everyone");
  await expect(announcements(page)).toContainText(
    "3 features set to Everyone. Not saved. 3 changes not saved.",
  );
  await shot(page, testInfo, "row-not-saved");

  await bulk(page, [AUDIT], "Turn off");
  await expect(row).not.toContainText("Not saved");
  await expect(announcements(page)).toContainText("2 changes not saved");
  await bulk(page, [NOTIFICATIONS, ROSTER], "Turn off");
  await expect(saveButton(page)).toHaveCount(0);
  await expect(announcements(page)).toContainText("Nothing to save.");
});

test("Confirm Save asks once naming every feature being changed, one confirmation saves them all, and the list stays up to date", async ({
  page,
  context,
}, testInfo) => {
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await bulk(page, [AUDIT, NOTIFICATIONS], "Turn on for everyone");
  await bulk(page, [TWO_STEP], "Turn off");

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
  await expect(rowOf(page, AUDIT)).not.toContainText("Not saved");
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
  await bulk(page, [AUDIT, NOTIFICATIONS, ROSTER], "Turn on for everyone");
  await askToSave(page);
  await confirmSave(page);
  await expect.poll(() => auditCount("audit-log")).toBe(before.audit + 1);
  expect(await auditCount("notifications")).toBe(before.notifications + 1);
  expect(await auditCount("roster")).toBe(before.roster + 1);
});

test("Confirm when one can't be saved none change and the dialog says nothing was saved", async ({
  page,
  context,
}, testInfo) => {
  await startOff();
  const admin = await signInSwitchAdmin(context);
  await page.goto(LIST);
  await bulk(page, [AUDIT, NOTIFICATIONS], "Turn on for everyone");
  await askToSave(page);
  // Taken away while the question is open, so the server refuses the save.
  await dropSwitchGrant(admin.id);
  await click(dialog(page).getByRole("button", { name: "Save 2 changes" }));
  const failed = dialog(page);
  await expect(
    failed.getByRole("heading", { name: "Nothing was saved" }),
  ).toBeVisible();
  await expect(failed).toContainText("none of the 2 changes were");
  await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(await storedState("audit-log")).toBe("off");
  expect(await storedState("notifications")).toBe("off");
  await click(failed.getByRole("button", { name: "Close" }));
  await expect(rowOf(page, AUDIT)).toContainText("Not saved");
  await shot(page, testInfo, "nothing-saved");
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
  await bulk(page, [AUDIT], "Turn on for everyone");
  await expect(saveButton(page)).toHaveCount(0);
  expect(await auditCount("audit-log")).toBe(before);

  // Changed and put back before saving is no change either.
  await bulk(page, [ROSTER], "Turn off");
  await bulk(page, [ROSTER], "Turn on for everyone");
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
    await bulk(page, [AUDIT, NOTIFICATIONS], "Turn on for everyone");
    expect(await browserWouldAsk(page)).toBe(true);

    const again = await openMenu(page);
    await click(again.getByRole("link", { name: "System", exact: true }));
    const ask = dialog(page);
    await expect(
      ask.getByRole("heading", { name: "Leave without saving?" }),
    ).toBeVisible();
    await expect(
      ask.getByText("2 changes to feature switches will be lost."),
    ).toBeVisible();
    await shot(page, testInfo, "leave-without-saving");
    await click(ask.getByRole("button", { name: "Keep editing" }));
    await expect(page).toHaveURL(new RegExp(`${LIST}$`));
    await expect(rowOf(page, AUDIT)).toContainText("Not saved");
    await expect(rowOf(page, NOTIFICATIONS)).toContainText("Not saved");

    await back(page);
    await expect(
      dialog(page).getByRole("heading", { name: "Leave without saving?" }),
    ).toBeVisible();
    await click(dialog(page).getByRole("button", { name: "Keep editing" }));
    await expect(page).toHaveURL(new RegExp(`${LIST}$`));
    await expect(rowOf(page, AUDIT)).toContainText("Not saved");

    // Leaving for good discards them.
    const last = await openMenu(page);
    await click(last.getByRole("link", { name: "System", exact: true }));
    await click(dialog(page).getByRole("button", { name: "Leave" }));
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

    await bulk(page, [AUDIT], "Turn on for everyone");
    await askToSave(page);
    await confirmSave(page);
    expect(await browserWouldAsk(page)).toBe(false);
    const again = await openMenu(page);
    await click(again.getByRole("link", { name: "System", exact: true }));
    await expect(page).toHaveURL(/\/system$/);
    await expect(dialog(page)).toHaveCount(0);
  });
});

test("Confirm choosing another feature, closing its details, or moving between the list and a feature's own page keeps every change and asks nothing", async ({
  page,
  context,
}, testInfo) => {
  await startOff();
  await signInSwitchAdmin(context);
  await page.goto(LIST);
  await bulk(page, [AUDIT], "Turn on for everyone");

  await openFeature(page, NOTIFICATIONS);
  if (isPhone(page)) {
    await expect(page).toHaveURL(new RegExp(at("notifications")));
    await click(radio(page, "Everyone"));
    await click(
      page.getByRole("link", { name: "Feature switches", exact: true }),
    );
    await expectSwitchPage(page, "Feature switches");
  } else {
    await expect(box(page, NOTIFICATIONS)).toBeVisible();
    await click(radio(page, "Everyone"));
    await openFeature(page, ROSTER);
    await expect(box(page, ROSTER)).toBeVisible();
    await click(
      page.getByRole("button", { name: "Close, and show the totals" }),
    );
    await expect(box(page, "Who sees the features now")).toBeVisible();
  }
  await expect(dialog(page)).toHaveCount(0);
  await expect(rowOf(page, AUDIT)).toContainText("Not saved");
  await expect(rowOf(page, NOTIFICATIONS)).toContainText("Not saved");
  await expect(
    page.getByRole("button", { name: "Save 2 changes" }),
  ).toBeVisible();
  await shot(page, testInfo, "changes-kept-between-views");
});

test("Confirm on a computer pressing a feature shows its details beside the list, with who sees it, choosing people and History, and the x shows the totals again", async ({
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
  await expect(box(page, "Who sees the features now")).toHaveCount(0);
  await expect(selectBox(page, ROSTER)).toBeVisible();
  for (const name of ["Off", "Some people", "Everyone"] as const) {
    await expect(radio(page, name)).toBeVisible();
  }
  await expect(radio(page, "Off")).toBeChecked();
  await expect(
    detail.getByText("Nobody sees it. Its pages answer “Page not found.”"),
  ).toBeVisible();
  await expect(box(page, "History")).toBeVisible();

  await click(radio(page, "Some people"));
  await expect(
    page.getByRole("button", { name: "Remove Testers" }),
  ).toBeVisible();
  await expect(page.getByPlaceholder("Add a person or group")).toBeVisible();
  await expect(rowOf(page, AUDIT)).toContainText("Off to Some people");
  await shot(page, testInfo, "feature-chosen");

  await openFeature(page, NOTIFICATIONS);
  await expect(box(page, NOTIFICATIONS)).toBeVisible();
  await expect(box(page, AUDIT)).toHaveCount(0);
  await click(page.getByRole("button", { name: "Close, and show the totals" }));
  await expect(box(page, "Who sees the features now")).toBeVisible();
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
  await expect(page.getByText("Not saved").first()).toBeVisible();
  await shot(page, testInfo, "feature-own-page");
  await click(
    page.getByRole("link", { name: "Feature switches", exact: true }),
  );
  await bulk(page, [NOTIFICATIONS], "Turn on for everyone");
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
  await bulk(page, [AUDIT], "Turn on for everyone");
  await askToSave(page);
  await confirmSave(page);
  await openFeature(page, AUDIT);
  const history = box(page, "History");
  await expect(history).toContainText(
    `${admin.name}, admin, turned it on for everyone`,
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

  await bulk(page, [stuck.label, AUDIT], "Turn on for everyone");
  await expect(
    page.getByText(`${stuck.label} isn't ready, so it stays off`).first(),
  ).toBeVisible();
  await expect(rowOf(page, AUDIT)).toContainText("Not saved");
  await expect(rowOf(page, stuck.label)).not.toContainText("Not saved");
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
  await bulk(page, [NOTIFICATIONS, ROSTER], "Turn on for everyone");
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
      page.getByRole("link", { name: "Feature switches", exact: true }),
    );
  }
  await expect(rowOf(page, AUDIT)).toContainText("Nobody chosen");
  await expect(rowOf(page, AUDIT)).toContainText("Not saved");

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
  await expect(rowOf(page, AUDIT)).toContainText("Not saved");
  await expect(page.getByRole("button", { name: "Save change" })).toBeVisible();
});

test("Confirm the list, the bar and the save question work from the keyboard, and each change is announced", async ({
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
  await page
    .getByRole("button", { name: "Turn on for everyone", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(announcements(page)).toContainText(
    "1 feature set to Everyone. Not saved. 1 change not saved.",
  );
  await expect(rowOf(page, AUDIT)).toContainText("Not saved");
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
  "graduation-order":
    "The graduation order, and graduating members from Membership",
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
          "These admins find Feature switches in their Admin menu and can turn features on or off, as you can.",
        ),
      ).toBeVisible();
      await expect(
        who.getByText("Only system admins can change feature switches."),
      ).toBeVisible();
      await pick(
        page,
        who.getByRole("combobox", { name: "Find an admin by name" }),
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
      await bulk(own, ["Audit log"], "Turn on for everyone");
      await askToSave(own);
      await confirmSave(own);
      await expect.poll(() => storedState("audit-log")).toBe("everyone");
      await checkAccessibility(own);
      await shot(own, testInfo, "granted-admin-changes-a-switch");

      await click(who.getByRole("button", { name: `Remove ${admin.name}` }));
      await expect(
        who.getByText("Only system admins can change feature switches."),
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
      .getByRole("combobox", { name: "Find an admin by name" })
      .boundingBox())!;
    expect(field.width).toBeCloseTo(640, 0);
  });
});

// Turning "Start a new term" on decides, for good, what the app does with every
// term there, so these put the terms' start records and jobs back too.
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
    await bulk(page, [START, AUDIT], "Turn on for everyone");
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
    await bulk(page, [START, AUDIT], "Turn on for everyone");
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
    await bulk(page, [START, AUDIT], "Turn on for everyone");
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
