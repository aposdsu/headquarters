import { expect } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  ago,
  cellOf,
  main,
  openLogs,
  rowsOf,
  searchBox,
  seedError,
  type Sql,
} from "./system-logs-helpers";
import { getDb } from "../../server/db/index.ts";
import { signInAsSystemAdmin, test } from "./system-page-helpers";
import { makeMember, tag } from "./roster-helpers";

// These tests read or change the error list as a whole (the Open errors box
// on System, and the one line the error check page's errors share), so they
// run alone and put the list back.

needsDatabase();

const sql = () => getDb().$client as unknown as Sql;

/** Empties the error list for `body` and puts every row back afterwards. */
async function withoutErrors(body: () => Promise<void>) {
  const kept = (await sql().query("select * from error_log")).rows;
  await sql().query("delete from error_log");
  try {
    await body();
  } finally {
    await sql().query("delete from error_log");
    await sql().query(
      "insert into error_log select * from json_populate_recordset(null::error_log, $1)",
      [JSON.stringify(kept)],
    );
  }
}

const ROUTE_ERROR = "Error check: route handler";

test("Confirm System shows Open errors with the three newest open errors and See all errors, and no box at all when none are open", async ({
  page,
  context,
}, testInfo) => {
  await withoutErrors(async () => {
    const t = tag();
    await signInAsSystemAdmin(context);
    await page.goto("/system");
    await expect(
      page.getByRole("heading", { level: 1, name: "System" }),
    ).toBeVisible();
    await expect(page.getByText("Open errors")).toHaveCount(0);

    // A fixed one, the newest of all, never counts.
    await seedError({
      message: `Fixed newest ${t}`,
      status: "fixed",
      lastSeen: ago(0),
    });
    await page.reload();
    await expect(page.getByText("Open errors")).toHaveCount(0);

    for (const [i, n] of [
      "oldest",
      "older",
      "middle",
      "newer",
      "newest",
    ].entries()) {
      await seedError({ message: `Err ${n} ${t}`, lastSeen: ago(5 - i) });
    }
    await page.reload();
    const box = page.getByRole("region", { name: "Open errors" }).or(
      page
        .locator("section, div")
        .filter({ has: page.getByRole("heading", { name: "Open errors" }) })
        .last(),
    );
    await expect(box).toBeVisible();
    await expect(box).toContainText("5");
    for (const n of ["newest", "newer", "middle"]) {
      await expect(box.getByText(`Err ${n} ${t}`)).toBeVisible();
    }
    for (const n of ["older", "oldest"]) {
      await expect(box.getByText(`Err ${n} ${t}`)).toHaveCount(0);
    }
    await expect(box.getByText(`Fixed newest ${t}`)).toHaveCount(0);
    await shot(page, testInfo, "system-open-errors");
    await click(box.getByRole("link", { name: "See all errors" }));
    await expect(page).toHaveURL(/\/system\/logs\?(.*&)?tab=errors/);
  });
});

test("Confirm the same error happening again is still one line with a higher count, and one marked as fixed opens again by itself when it comes back", async ({
  page,
  context,
}, testInfo) => {
  test.skip(isPhone(page), "Tables are read on a computer.");
  await withoutErrors(async () => {
    await signInAsSystemAdmin(context);
    const cause = async () => {
      const res = await page.request.post("/api/error-check", {
        data: { kind: "route" },
      });
      expect(res.status()).toBe(500);
    };
    const times = async () => {
      await openLogs(page, "errors");
      await searchBox(page).fill(ROUTE_ERROR);
      const row = rowsOf(page, ROUTE_ERROR);
      await expect(row).toHaveCount(1);
      return {
        row,
        count: Number((await cellOf(page, row, "Times")).replace(/,/g, "")),
      };
    };

    await cause();
    await cause();
    await cause();
    const first = await times();
    expect(first.count).toBe(3);
    await expect(first.row.getByText("Open", { exact: true })).toBeVisible();

    await click(first.row.getByRole("cell").first());
    await click(page.getByRole("button", { name: "Mark as fixed" }));
    await expect(
      page.getByRole("button", { name: "Mark as fixed" }),
    ).toHaveCount(0);
    const fixed = await times();
    await expect(fixed.row.getByText("Open", { exact: true })).toHaveCount(0);
    expect(fixed.count).toBe(3);
    await shot(page, testInfo, "logs-error-fixed");

    await cause();
    const again = await times();
    expect(again.count).toBe(4);
    await expect(again.row.getByText("Open", { exact: true })).toBeVisible();
    await shot(page, testInfo, "logs-error-reopened");
  });
});

test("Confirm giving the admin role logs the detail Made an admin, and taking it away logs Admin role removed", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(90_000);
  const t = tag();
  const person = await makeMember({ lastName: `Roled${t}`, signIn: true });
  const name = `Pat ${person.lastName}`;
  try {
    await signInAsSystemAdmin(context);
    await page.goto("/system/admins");
    await click(
      main(page).getByRole("button", { name: "Add an admin", exact: true }),
    );
    const add = page.getByRole("dialog");
    await click(add.getByRole("combobox", { name: "Member" }));
    await page.keyboard.type(person.lastName);
    await click(
      page.getByRole("option", { name: new RegExp(person.lastName) }).first(),
    );
    const done = page.getByRole("button", { name: "Done" });
    if (isPhone(page) && (await done.isVisible())) await click(done);
    await click(add.getByRole("button", { name: "Add admin", exact: true }));
    await expect(add).toBeHidden();
    await expect(main(page).getByText(name).first()).toBeVisible();

    await click(main(page).getByRole("button", { name: `More for ${name}` }));
    await click(page.getByRole("menuitem", { name: "Remove admin role…" }));
    await click(
      page
        .getByRole("dialog")
        .getByRole("button", { name: /^Remove admin( role)?$/ }),
    );
    await expect(main(page).getByText(name)).toHaveCount(0);

    await openLogs(page, "all");
    await searchBox(page).fill(person.lastName);
    const entries = main(page)
      .getByRole("row")
      .or(main(page).getByRole("listitem"))
      .filter({ hasText: person.lastName });
    await expect(entries.filter({ hasText: "Made an admin" })).toHaveCount(1);
    await expect(entries.filter({ hasText: "Admin role removed" })).toHaveCount(
      1,
    );
    await shot(page, testInfo, "logs-admin-role-details");
  } finally {
    await getDb().$client.query("delete from admins where member_id = $1", [
      person.id,
    ]);
  }
});
