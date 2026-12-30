import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { checkAccessibility, expect } from "../support/test";
import { asSystemAdmin, test } from "./system-page-helpers";
import { signIn } from "../support/auth";
import { SEEDED, shot } from "./shell-helpers";

// The "Jobs that keep failing" section of the System page. The outbox is shared
// by the whole run and the empty list needs no failing job in it, so this runs
// apart from all other specs.

const MARK = "e2e-failing-jobs";
const TITLE = "Jobs that keep failing";

const query = (sql: string, params: unknown[] = []) =>
  getDb().$client.query(sql, params);

const section = (page: Page) =>
  page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: TITLE, exact: true }),
  });

/** A job left to the daily sweep, queued on Mar 14 at 9:20 AM chapter time. */
async function addFailedJob(kind: string, error = "Google answered 503.") {
  const { rows } = await query(
    "select value from chapter_settings where name = 'timeZone'",
  );
  const zone = (rows[0]?.value as string) || "America/Los_Angeles";
  const now = new Date();
  // The latest Mar 14 that has passed.
  const year = now.getUTCFullYear() - (now.getUTCMonth() < 3 ? 1 : 0);
  await query(
    `insert into outbox (key, kind, payload, attempts, failures, waiting, last_error, created_at)
     values ($1, $2, '{}', 5, 7, false, $3, $4::timestamp at time zone $5)`,
    [
      `${MARK}:${randomUUID()}`,
      kind,
      `Error: ${error}\n    at send (app.js:1:1)`,
      `${year}-03-14 09:20:00`,
      zone,
    ],
  );
}

const removeAdded = () =>
  query("delete from outbox where key like $1", [`${MARK}:%`]);

test.afterEach(async () => {
  await removeAdded();
});

test("Confirm the system admin sees each job that keeps failing with its kind, when it was queued, how often it failed and its last error, and that the box is gone when there are none", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  // Other specs' failed jobs are set aside, and put back afterwards.
  const { rows: others } = await query(
    `update outbox set done_at = now()
     where done_at is null and (attempts >= 5 or failures >= 5) returning id`,
  );
  try {
    await addFailedJob("pledge-packet");
    await addFailedJob("roof-survey");
    await addFailedJob("banner-proof", "Marisol Quintero");
    await asSystemAdmin(page, async () => {
      const jobs = section(page);
      for (const kind of ["Pledge packet", "Roof survey"]) {
        const row = jobs
          .getByRole("listitem")
          .or(jobs.getByRole("row"))
          .filter({ hasText: kind });
        await expect(row).toContainText(/Queued Mar 14(, \d{4})? at 9:20\sAM/);
        await expect(row).toContainText("Failed 7 times");
        await expect(row).toContainText("Last error: Google answered 503.");
      }
      const hidden = jobs
        .getByRole("listitem")
        .or(jobs.getByRole("row"))
        .filter({ hasText: "Banner proof" });
      await expect(hidden).toContainText(
        "Its error isn't shown, because it may say something private.",
      );
      await expect(jobs).not.toContainText("Marisol");
      await expect(jobs).not.toContainText("app.js");
      await expect(
        page.getByRole("link", { name: "3 jobs keep failing" }),
      ).toHaveAttribute("href", /#failed-jobs$/);
      await checkAccessibility(page);
      await jobs.scrollIntoViewIfNeeded();
      await shot(page, testInfo, "failing-jobs-listed");

      await removeAdded();
      await page.reload();
      // The box shows only while a job keeps failing, so with none it's gone.
      await expect(
        page.getByRole("heading", { level: 1, name: "System" }),
      ).toBeVisible();
      await expect(jobs).toHaveCount(0);
      await expect(page.getByText("No jobs keep failing.")).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: /keeps? failing/ }),
      ).toHaveCount(0);
      await shot(page, testInfo, "failing-jobs-none");
    });
  } finally {
    await query("update outbox set done_at = null where id = any($1::uuid[])", [
      others.map((r) => r.id),
    ]);
  }
});

test("Confirm an admin gets nothing of the jobs that keep failing, in neither the page's HTML nor its data, since the System page is not theirs", async ({
  page,
  context,
  shared,
}, testInfo) => {
  void shared;
  await addFailedJob("pledge-packet");
  await signIn(context, SEEDED.admin);
  await page.goto("/system");
  await expect(
    page.getByRole("heading", { level: 1, name: "System" }),
  ).toHaveCount(0);
  await expect(section(page)).toHaveCount(0);
  await shot(page, testInfo, "failing-jobs-hidden");

  for (const headers of [{}, { RSC: "1" }] as Record<string, string>[]) {
    const res = await page.request.get("/system", { headers });
    expect(res.status()).toBe(404);
    expect(await res.text()).not.toMatch(
      /keeps? failing|Pledge packet|pledge-packet|Google answered 503/,
    );
  }
});
