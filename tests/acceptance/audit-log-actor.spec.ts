import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { auditLog } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { tag } from "./roster-helpers";
import { SEEDED, isPhone, needsDatabase, shot } from "./shell-helpers";

// Two kinds of entry have no member behind them: a developer's change made
// with the feature switch command, and a change the system admin made. The
// audit log must tell them apart in its actor column, by the entry's actor kind
// and never by guessing from its action or text. Entries are written the way
// each of them writes its own, and found by a record name no other test
// uses. They are the newest rows, so they show on the first page.

needsDatabase();

const row = (page: Page, text: string) =>
  page
    .getByRole("main")
    .getByRole(isPhone(page) ? "listitem" : "row")
    .filter({ hasText: text });

test("Confirm a switch changed with the feature switch command shows A developer as who made the change", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const label = `Switch ${t}`;
  await getDb()
    .insert(auditLog)
    .values({
      at: new Date(),
      actorMemberId: null,
      actorKind: "developer",
      action: "feature-switches.change",
      summary: `A developer turned ${label} on for everyone`,
      recordType: "feature-switch",
      recordId: randomUUID(),
      recordName: label,
    });
  await signIn(context, SEEDED.admin);
  await page.goto("/admin/audit");

  const entry = row(page, label).first();
  await expect(entry).toBeVisible();
  await expect(entry.getByText("A developer", { exact: true })).toBeVisible();
  await expect(entry.getByText("System admin")).toHaveCount(0);
  await shot(page, testInfo, "audit-log-actor-developer");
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
