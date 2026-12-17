// Acceptance tests for the member details report's screens. The file's
// contents, field privacy and the refusals are in reports.test.ts (Vitest).
//
// The report lists every member in the e2e database, which other specs add to,
// so these look only for members they made and never assert a total.
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { officerWith, query } from "./officer-table-helpers";
import { answer, cleanUpFields, makeField } from "./profile-fields-helpers";
import { makeAccountType, makeMany, makeMember, tag } from "./roster-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();
test.afterEach(async () => {
  if (process.env.DATABASE_URL) await cleanUpFields();
});

const REPORTS = "/reports";
const REPORT = "/reports/member-details";
const PHONE = "+1 555 010 0000";

const main = (page: Page) => page.getByRole("main");
const downloadButton = (page: Page) =>
  page.getByRole("button", { name: "Download CSV", exact: true });

test("Confirm an officer opens Member details from Reports and downloads a CSV of members without the fields they can't see", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith("view-reports", "download-csvs");
  const field = await makeField("Locker code", { visibility: "private" });
  const member = await makeMember({
    lastName: `Report${tag()}`,
    phone: PHONE,
  });
  const secret = `locker-${tag()}`;
  await answer(member.id, { [field.id]: secret });
  // More than a page of most lists, to show the report isn't paginated.
  const prefix = `Many${tag()}`;
  const type = await makeAccountType(`Type ${tag()}`);
  await makeMany(prefix, 60, type.id);

  await signIn(context, officer.email);
  await page.goto(REPORTS);
  await expect(
    main(page).getByText("Ready-made", { exact: true }),
  ).toBeVisible();
  await click(main(page).getByRole("link", { name: /^Member details/ }));
  await expect(page).toHaveURL(new RegExp(`${REPORT}$`));
  await expect(
    page.getByRole("heading", { name: "Member details", level: 1 }),
  ).toBeVisible();
  // The way back is in the app bar on phones and beside the title on desktop.
  const bar = isPhone(page) ? page.getByRole("banner") : main(page);
  await expect(
    bar.getByRole("link", { name: "Reports", exact: true }),
  ).toBeVisible();

  // The whole response, the data sent with the page included.
  const res = await page.goto(REPORT);
  const sent = await res!.text();
  expect(sent).toContain(member.lastName);
  expect(sent).not.toContain(secret);

  const table = main(page).getByRole("table");
  const rows = table.getByRole("row");
  const row = rows.filter({ hasText: member.lastName });
  await expect(row).toContainText(PHONE);
  await expect(rows.filter({ hasText: prefix })).toHaveCount(60);
  await expect(
    table.getByRole("columnheader", { name: "Name", exact: true }),
  ).toBeVisible();
  await expect(
    table.getByRole("columnheader", { name: field.name }),
  ).toHaveCount(0);
  // The box header counts every row under the column headings.
  const counter = await main(page)
    .getByText(/^[\d,]+ members$/)
    .innerText();
  await expect(rows).toHaveCount(Number(counter.replace(/\D/g, "")) + 1);

  // A wide table scrolls inside its box, never the whole page.
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
  const button = downloadButton(page);
  if (isPhone(page)) {
    const box = (await button.boundingBox())!;
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([40, 40]);
  } else {
    await expect(button).toHaveText("Download CSV");
  }
  await shot(page, testInfo, "member-details-report");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(button),
  ]);
  const fileName = download.suggestedFilename();
  expect(fileName).toMatch(/^members-\d{4}-\d{2}-\d{2}\.csv$/);
  await expect(page.getByText(`Downloaded ${fileName}.`)).toBeVisible();
  const csv = await readFile(await download.path(), "utf8");
  expect(csv).toContain(member.lastName);
  expect(csv).toContain(PHONE);
  expect(csv).not.toContain(secret);
  expect(csv).not.toContain(field.name);
  await shot(page, testInfo, "member-details-downloaded");

  const audited = await query(
    "select 1 from audit_log where action = 'reports.download-member-details' and actor_member_id = $1",
    [officer.id],
  );
  expect(audited).toHaveLength(1);
});

test("Confirm a member without Download CSVs sees the Member details report with no Download CSV button", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith("view-reports");
  await signIn(context, officer.email);
  await page.goto(REPORT);
  await expect(
    page.getByRole("heading", { name: "Member details", level: 1 }),
  ).toBeVisible();
  await expect(
    main(page).getByRole("row").filter({ hasText: officer.lastName }),
  ).toBeVisible();
  await expect(downloadButton(page)).toHaveCount(0);
  await shot(page, testInfo, "member-details-without-download");
});

test("Confirm a member without View reports can't open Reports or the Member details report", async ({
  context,
  page,
}, testInfo) => {
  const officer = await officerWith("download-csvs");
  const member = await makeMember({ lastName: `Report${tag()}` });
  await signIn(context, officer.email);

  for (const path of [REPORTS, REPORT]) {
    const res = await page.goto(path);
    await expect(
      page.getByText("You don't have permission to see this."),
    ).toBeVisible();
    expect(await res!.text(), path).not.toContain(member.email);
    await expect(
      page.getByRole("link", { name: /^Member details/ }),
    ).toHaveCount(0);
    await expect(downloadButton(page)).toHaveCount(0);
  }
  await shot(page, testInfo, "member-details-no-permission");
});
