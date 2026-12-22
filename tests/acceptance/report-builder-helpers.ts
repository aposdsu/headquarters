// How the report builder is driven, at phone and desktop width.
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { expect } from "../support/test";
import { choose } from "./roster-helpers";
import { click, isPhone } from "./shell-helpers";

export const NEW = "/reports/new";
export const SAVED_URL = /\/reports\/[0-9a-f]{8}-[0-9a-f-]{27}$/;

export const main = (page: Page) => page.getByRole("main");
export const rows = (page: Page, text: string) =>
  main(page).getByRole("table").getByRole("row").filter({ hasText: text });
export const columnHeader = (page: Page, name: string) =>
  main(page).getByRole("columnheader", { name: new RegExp(`^${name}`) });

/** Closes whatever panels and sheets are open over the report. */
export async function closePanels(page: Page) {
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 500 });
  }).toPass();
}

/** Where "Report on" and "Term" are: the page, or the sheet on a phone. */
export async function openSettings(page: Page) {
  if (!isPhone(page)) return;
  await click(page.getByRole("button", { name: "Edit", exact: true }));
  await expect(
    page.getByRole("dialog", { name: "Report settings" }),
  ).toBeVisible();
}

export async function pickSetting(
  page: Page,
  field: "Report on" | "Term",
  option: string,
) {
  await openSettings(page);
  await choose(page, field, option);
  if (isPhone(page)) await closePanels(page);
}

export async function showColumns(page: Page, ...names: string[]) {
  let panel: Locator;
  if (isPhone(page)) {
    await openSettings(page);
    panel = page.getByRole("dialog", { name: "Report settings" });
  } else {
    await click(page.getByRole("button", { name: /^Columns/ }));
    panel = page.getByRole("dialog");
  }
  for (const name of names) {
    await panel.getByRole("checkbox", { name, exact: true }).check();
  }
  await closePanels(page);
}

/** Adds the filter "<column> contains <value>". */
export async function addFilter(page: Page, column: string, value: string) {
  await openSettings(page);
  await click(page.getByRole("button", { name: /^Filter/ }));
  await click(page.getByRole("button", { name: "Add a filter" }));
  await choose(page, "Column", column);
  await choose(page, "Condition", "contains");
  await page.getByRole("textbox", { name: "Value" }).fill(value);
  await closePanels(page);
}

/** A report saved through the action, as `by`; returns its id. */
export async function savedReport(
  by: { id: string },
  report: {
    name: string;
    search: string;
    shared?: boolean;
    columns?: string[];
    /** Anything else about the definition, over the members defaults. */
    more?: Record<string, unknown>;
  },
) {
  const actions: Record<string, unknown> = await import(
    /* @vite-ignore */ "../../server/actions/reports.ts"
  );
  const saveReport = actions.saveReport as (
    ...args: unknown[]
  ) => Promise<{ ok: boolean; data: { id: string } }>;
  const before = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
  try {
    const r = await saveReport(
      getDb(),
      { memberId: by.id },
      {
        name: report.name,
        subject: "members",
        term: "current",
        columns: report.columns ?? ["name", "email"],
        filters: {
          rows: [
            { column: "name", condition: "contains", value: report.search },
          ],
        },
        view: "table",
        shared: report.shared ?? false,
        ...report.more,
      },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id;
  } finally {
    if (before === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = before;
  }
}

/** A credit report holds its usual columns, four of them, and can be saved. */
export async function expectUsualCredit(page: Page) {
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeEnabled();
  for (const column of ["Member", "Requirement", "Hours", "Count"]) {
    await expect(columnHeader(page, column)).toBeVisible();
  }
  if (isPhone(page)) {
    await expect(main(page).getByText(/ · 4 columns · /)).toBeVisible();
  } else {
    await expect(
      page.getByRole("button", { name: /^Columns\s*4$/ }),
    ).toBeVisible();
  }
}

/** The kind and term, as the page says them at this width. */
export async function expectAbout(page: Page, kind: string, term: string) {
  if (isPhone(page)) {
    await expect(
      main(page).getByText(new RegExp(`${kind} · ${term} · `)),
    ).toBeVisible();
    return;
  }
  await expect(page.getByRole("combobox", { name: "Report on" })).toContainText(
    kind,
  );
  await expect(page.getByRole("combobox", { name: "Term" })).toContainText(
    term,
  );
}
