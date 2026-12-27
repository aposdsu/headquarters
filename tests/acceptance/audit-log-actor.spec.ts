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

// How often the words appear in everything a row says.
const timesSaid = async (entry: Locator) =>
  (await entry.innerText()).match(/a developer/gi)?.length ?? 0;

/** Runs the real command, and finds the newest row it wrote. */
async function changeWithCommand(context: BrowserContext, page: Page) {
  await changeSwitch(getDb(), "calendar-reading", "everyone", []);
  await signIn(context, SEEDED.admin);
  await page.goto("/admin/audit");
  const entry = row(page, "Calendar reading on for everyone").first();
  await expect(entry).toBeVisible();
  return entry;
}

switchTest(
  "Confirm on a phone a switch changed with the command reads as A developer turned it, with A developer written once",
  async ({ context, page }, testInfo) => {
    switchTest.skip(!isPhone(page), "The phone's row");
    const entry = await changeWithCommand(context, page);

    await expect(entry).toContainText(
      /A developer\s*turned Calendar reading on for everyone/i,
    );
    expect(await timesSaid(entry)).toBe(1);
    await shot(page, testInfo, "audit-log-developer-once");
  },
);

switchTest(
  "Confirm on desktop a switch changed with the command shows A developer with its square under Who, and What starts with Turned",
  async ({ context, page }, testInfo) => {
    switchTest.skip(isPhone(page), "The desktop table");
    const entry = await changeWithCommand(context, page);

    // When, Who, What, Record.
    const who = entry.getByRole("cell").nth(1);
    await expect(who).toHaveText("A developer");
    // The square is decorative, so only the icon's own name tells which it is.
    await expect(who.locator("svg.lucide-user-cog")).toBeVisible();
    await expect(entry.getByRole("cell").nth(2)).toHaveText(
      /^Turned Calendar reading on for everyone\.?$/,
    );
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

test("Confirm an older entry that starts with A developer shows without those words", async ({
  context,
  page,
}, testInfo) => {
  const label = `Switch ${tag()}`;
  await seed("developer", `A developer turned ${label} on for everyone`, label);
  await signIn(context, SEEDED.admin);
  await page.goto("/admin/audit");

  const entry = row(page, label).first();
  await expect(entry).toContainText(
    new RegExp(`turned ${label} on for everyone`, "i"),
  );
  // Once, as who made the change.
  expect(await timesSaid(entry)).toBe(1);
  await shot(page, testInfo, "audit-log-developer-old-entry");
});

test("Confirm the Person filter offers A developer beside System admin and HQ, and choosing it lists only developers' changes", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await seed("developer", `Turned Dev ${t} off`, `Dev ${t}`);
  await seed("system-admin", `Turned Admin ${t} off`, `Admin ${t}`);
  await signIn(context, SEEDED.admin);
  await page.goto("/admin/audit");

  if (isPhone(page)) {
    await click(page.getByRole("button", { name: /^Filter/ }));
  }
  await click(page.getByRole("combobox", { name: "Person" }));
  for (const name of ["System admin", "HQ", "A developer"]) {
    await expect(page.getByRole("option", { name, exact: true })).toBeVisible();
  }
  await click(page.getByRole("option", { name: "A developer", exact: true }));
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
  await expect(entry.getByText("System admin", { exact: true })).toBeVisible();
  await expect(entry.getByText("A developer", { exact: true })).toHaveCount(0);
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

  await expect(row(page, recorded).first()).toContainText(email);
  const plain = row(page, unrecorded).first();
  await expect(plain.getByText("System admin", { exact: true })).toBeVisible();
  await expect(plain).not.toContainText("@");
  await shot(page, testInfo, "audit-log-before-names");
});
