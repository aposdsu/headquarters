import { randomUUID } from "node:crypto";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { auditLog } from "../../server/db/schema.ts";
import { changeSwitch } from "../../server/features/command.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { test as switchTest } from "./feature-switches-page-helpers";
import { tag } from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";

// Two kinds of entry have no member behind them: a developer's change made
// with the feature switch command, and a change the system admin made. The
// audit log must tell them apart in its actor column, by the entry's actor kind
// and never by guessing from its action or text. Who made a change is said once,
// there, and never again in the sentence. The command's own entries come from
// running it (holding the switch rows' lock, which puts them back); the rest
// are inserted and found by a record name no other test uses. They are the
// newest rows, so they show on the first page.

needsDatabase();

const row = (page: Page, text: string) =>
  page
    .getByRole("main")
    .getByRole(isPhone(page) ? "listitem" : "row")
    .filter({ hasText: text });

/** A row's text under one column, found by the column's place in the header. */
async function cellOf(page: Page, entry: Locator, column: string) {
  const heads = (
    await page
      .getByRole("main")
      .getByRole("table")
      .first()
      .getByRole("columnheader")
      .allInnerTexts()
  ).map((h) => h.trim());
  const at = heads.findIndex(
    (h) => h === column || h.startsWith(`${column}\n`),
  );
  expect(at, `column ${column} in ${heads.join(", ")}`).toBeGreaterThanOrEqual(
    0,
  );
  return (await entry.getByRole("cell").nth(at).innerText()).trim();
}

/** Who made the change: the Person cell, or the phone row's third line. */
async function personOf(page: Page, entry: Locator) {
  if (!isPhone(page)) return cellOf(page, entry, "Person");
  const line = await entry.locator("button > span").last().innerText();
  return line.split(" · ")[0]!.trim();
}

// How often the words appear in everything a row says.
const timesSaid = async (entry: Locator) =>
  (await entry.innerText()).match(/a developer/gi)?.length ?? 0;

/** Runs the real command, and finds the newest row it wrote. */
async function changeWithCommand(context: BrowserContext, page: Page) {
  await changeSwitch(getDb(), "calendar-reading", "everyone", []);
  await signIn(context, SEEDED.admin);
  await page.goto("/admin/audit");
  const entry = row(page, "Calendar reading")
    .filter({ hasText: "On for everyone" })
    .first();
  await expect(entry).toBeVisible();
  return entry;
}

switchTest(
  "Confirm on a phone a switch changed with the command reads as A developer once in its row, without the sentence",
  async ({ context, page }, testInfo) => {
    switchTest.skip(!isPhone(page), "The phone's row");
    const entry = await changeWithCommand(context, page);

    await expect(entry).toContainText("A developer");
    expect(await timesSaid(entry)).toBe(1);
    await expect(entry).not.toContainText(/turned calendar reading on/i);
    await shot(page, testInfo, "audit-log-developer-once");
  },
);

switchTest(
  "Confirm on desktop a switch changed with the command shows A developer under Person, no avatar, and the sentence is not a column",
  async ({ context, page }, testInfo) => {
    switchTest.skip(isPhone(page), "The desktop table");
    const entry = await changeWithCommand(context, page);

    expect(await cellOf(page, entry, "Person")).toBe("A developer");
    await expect(
      entry.getByRole("cell").filter({ has: page.locator("img") }),
    ).toHaveCount(0);
    await expect(entry).not.toContainText(/turned calendar reading on/i);
    await shot(page, testInfo, "audit-log-developer-columns");
  },
);

/** An entry written the way the system admin or an older command wrote it. */
async function seed(
  actorKind: "developer" | "system-admin",
  summary: string,
  record: string,
) {
  await getDb().insert(auditLog).values({
    at: new Date(),
    actorMemberId: null,
    actorKind,
    action: "feature-switches.change",
    summary,
    recordType: "feature-switch",
    recordId: randomUUID(),
    recordName: record,
  });
}

test("Confirm an older entry that starts with A developer keeps its sentence as the entry panel title and shows A developer once in its row", async ({
  context,
  page,
}, testInfo) => {
  const label = `Switch ${tag()}`;
  await seed("developer", `A developer turned ${label} on for everyone`, label);
  await signIn(context, SEEDED.admin);
  await page.goto("/admin/audit");

  const entry = row(page, label).first();
  await expect(entry).toBeVisible();
  // Once, as who made the change; the sentence is the entry panel's title.
  expect(await personOf(page, entry)).toBe("A developer");
  if (isPhone(page)) {
    // The phone row's second line is an older entry's sentence.
    await expect(entry).toContainText(/turned .* on for everyone/i);
    expect(await timesSaid(entry), "A developer is said once").toBe(1);
  } else {
    expect(await timesSaid(entry)).toBe(1);
    await expect(entry).not.toContainText(/turned .* on for everyone/i);
  }
  await click(entry);
  // The title is the sentence with the actor taken off and the first letter
  // raised, never "A developer turned ...".
  await expect(
    page.getByRole("heading", {
      name: `Turned ${label} on for everyone`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /^A developer/i }),
  ).toHaveCount(0);
  await shot(page, testInfo, "audit-log-developer-old-entry");
});

test("Confirm the Person filter offers A developer beside System admin and The app, and choosing it lists only developers' changes", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await seed("developer", `Turned Dev ${t} off`, `Dev ${t}`);
  await seed("system-admin", `Turned Admin ${t} off`, `Admin ${t}`);
  await signIn(context, SEEDED.admin);
  await page.goto("/admin/audit");
  await expect(
    page.getByText("Every change in the app. Pacific time.", { exact: true }),
  ).toBeVisible();

  if (isPhone(page)) {
    await click(page.getByRole("button", { name: /^Filter/ }));
  }
  await click(page.getByRole("combobox", { name: "Person" }));
  const people = page.getByRole("listbox", { name: "People" });
  for (const name of ["System admin", "The app", "A developer"]) {
    await expect(
      people.getByRole("option", { name, exact: true }),
    ).toBeVisible();
  }
  await click(people.getByRole("option", { name: "A developer", exact: true }));
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: /^Show \d+ changes?$/ }));
  }

  // The unfiltered list stays until the filtered one replaces it.
  await expect(row(page, `Admin ${t}`)).toHaveCount(0);
  await expect(row(page, `Dev ${t}`).first()).toBeVisible();
  // By who made the change, not by the words: a developer's sentence may name
  // the system admin.
  await expect(
    row(page, "").getByText("System admin", { exact: true }),
  ).toHaveCount(0);
  await shot(page, testInfo, "audit-log-filter-developer");
});

test("Confirm a change the system admin made still shows System admin as who made the change", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const record = `Admin record ${t}`;
  await getDb()
    .insert(auditLog)
    .values({
      at: new Date(),
      actorMemberId: null,
      actorKind: "system-admin",
      action: "admins.add",
      summary: `Made an admin ${record}`,
      recordType: "member",
      recordId: randomUUID(),
      recordName: record,
    });
  await signIn(context, SEEDED.admin);
  await page.goto("/admin/audit");

  const entry = row(page, record).first();
  await expect(entry).toBeVisible();
  expect(await personOf(page, entry)).toBe("System admin");
  await expect(entry).not.toContainText("A developer");
  await shot(page, testInfo, "audit-log-actor-system-admin");
});

test("Confirm entries recorded before names stay as recorded: no system admin recorded shows System admin, and one recorded with an email keeps showing that email", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const email = `before-names-${t}@example.test`;
  const recorded = `Admin recorded ${t}`;
  const unrecorded = `Admin unrecorded ${t}`;
  for (const [record, actorName] of [
    [recorded, email],
    [unrecorded, null],
  ] as const)
    await getDb()
      .insert(auditLog)
      .values({
        at: new Date(),
        actorMemberId: null,
        actorKind: "system-admin",
        actorName,
        action: "admins.add",
        summary: `Made an admin ${record}`,
        recordType: "member",
        recordId: randomUUID(),
        recordName: record,
      });
  await signIn(context, SEEDED.admin);
  await page.goto("/admin/audit");

  expect(await personOf(page, row(page, recorded).first())).toBe(email);
  const plain = row(page, unrecorded).first();
  expect(await personOf(page, plain)).toBe("System admin");
  await expect(plain).not.toContainText("@");
  await shot(page, testInfo, "audit-log-before-names");
});
