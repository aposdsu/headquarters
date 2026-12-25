// Helpers for the reports specs that list members: Member progress (/reports/progress)
// and Who owes what (/money). Every test makes its own account types, requirements,
// members and officers in the e2e database, with names carrying a tag no other
// test uses, narrows the table to them with the search field and never asserts a
// total, so parallel tests never share anything and nothing seeded is changed.
//
// Assumed markup (everything is found by role and visible text):
// - Member progress is a real table; its column headers are "Member", "Behind on",
//   one for each requirement (named as the requirement), "Owes" (money officers
//   only) and, on desktop, "Account type"; a member's row holds a link named by
//   their name. A requirement's cell holds the figure ("1h of 100h", "3 of 6")
//   and the status ("Behind", "On pace", "Met"); a counter's cell holds the count
//   alone; a requirement the member doesn't owe holds "–" with the accessible text
//   "Doesn't owe <requirement>".
// - "Show" and "Account type" are selects (a native one or one that opens a list)
//   on tablets and desktop. On phones both are in the sheet "Filter" opens, which
//   a button "Show 2 members" closes.
// - "Copy emails" and "Copy phones" are buttons, and "Download CSV" is a button
//   (an icon button on phones, named the same).
import { readFile } from "node:fs/promises";
import type { Download, Locator, Page } from "@playwright/test";
import Papa from "papaparse";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  requirements,
  requirementTargets,
  requirementTerms,
} from "../../server/db/schema.ts";
import { seedTerms } from "../../server/db/seed.ts";
import { expect } from "../support/test";
import { arrangeDues, makeTreasurer } from "./dues-helpers";
import { headers, query } from "./officer-table-helpers";
import {
  THIS_TERM,
  makeAccountType,
  makeMember,
  searchField,
  tag,
} from "./roster-helpers";
import { click, isPhone } from "./shell-helpers";

export { arrangeDues, makeTreasurer, searchField, tag };

/** A term's name as it is written in an address and a file name: "Fall 2026" is "fall-2026". */
export const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** The slug of the term the seeded chapter is in, and of the one before it. */
export const THIS_SLUG = slugOf(seedTerms.fall2026.name);
export const LAST_SLUG = slugOf(seedTerms.spring2026.name);
export const LAST_TERM = seedTerms.spring2026.id;

export const PROGRESS = "/reports/progress";

export const main = (page: Page) => page.getByRole("main");

export const downloadButton = (page: Page) =>
  page.getByRole("button", { name: "Download CSV", exact: true });

// The last requirement's time of making. Lists put requirements oldest first,
// to the millisecond, and two made within one would come in the order of their
// random ids.
let lastMade = 0;

/** A requirement for a term with what each account type owes (hours in minutes). */
export async function makeRequirement(
  name: string,
  kind: "hours" | "count" | "counter" | "percentage",
  targets: [accountTypeId: string, amount: number][] = [],
  termId: string = THIS_TERM,
) {
  const db = getDb();
  lastMade = Math.max(Date.now(), lastMade + 1);
  const [r] = await db
    .insert(requirements)
    .values({ name, color: "green", kind, createdAt: new Date(lastMade) })
    .returning({ id: requirements.id });
  await db.insert(requirementTerms).values({ requirementId: r!.id, termId });
  for (const [accountTypeId, amount] of targets) {
    await db
      .insert(requirementTargets)
      .values({ requirementId: r!.id, termId, accountTypeId, amount });
  }
  return { id: r!.id, name };
}

export async function addCredit(
  requirementId: string,
  memberId: string,
  amount: number,
  termId: string = THIS_TERM,
) {
  await getDb()
    .insert(credits)
    .values({ requirementId, termId, memberId, amount });
}

export const removeMember = (memberId: string) =>
  query("update members set removed_at = now() where id = $1", [memberId]);

/**
 * Members who owe requirements this term, all named with this tag:
 *   behind   Service 1h of 100h (behind), Interviews 100 of 100 (met)
 *   pace     Service 99h 59m of 100h (on pace), Interviews met
 *   met      everything met, and 4 on Visits, which has no target
 *   twice    Service 1h of 100h and Interviews 1 of 100: behind on both
 *   mentee   another account type: only Mentoring, met
 *   nothing  no account type, owes nothing; removed was taken out of the chapter
 * The amounts read the same on any day of the term: an hour of 100 is always
 * behind, a minute short of the target is always on pace.
 */
export async function progressScene() {
  const t = tag();
  const type = await makeAccountType(`Prog type ${t}`);
  const other = await makeAccountType(`Mentor type ${t}`);
  const service = await makeRequirement(`Service ${t}`, "hours", [
    [type.id, 6000],
  ]);
  const interviews = await makeRequirement(`Interviews ${t}`, "count", [
    [type.id, 100],
  ]);
  const visits = await makeRequirement(`Visits ${t}`, "counter");
  const mentoring = await makeRequirement(`Mentoring ${t}`, "hours", [
    [other.id, 6000],
  ]);
  const person = (who: string, typeId?: string) =>
    makeMember({
      lastName: `${who}${t}`,
      typeId,
      phone: `555-${t}-${who}`,
      email: `${who.toLowerCase()}-${t}@example.test`,
    });
  const [behind, pace, met, twice, mentee, nothing, removed] =
    await Promise.all([
      person("Behind", type.id),
      person("Pace", type.id),
      person("Met", type.id),
      person("Twice", type.id),
      person("Mentee", other.id),
      person("Nothing"),
      person("Removed", type.id),
    ]);
  await removeMember(removed.id);
  for (const m of [behind, pace, met, removed]) {
    await addCredit(interviews.id, m.id, 100);
  }
  await addCredit(interviews.id, twice.id, 1);
  await addCredit(service.id, behind.id, 60);
  await addCredit(service.id, pace.id, 5999);
  await addCredit(service.id, met.id, 6000);
  await addCredit(service.id, twice.id, 60);
  await addCredit(service.id, removed.id, 60);
  await addCredit(visits.id, met.id, 4);
  await addCredit(mentoring.id, mentee.id, 6000);
  return {
    t,
    type,
    other,
    service,
    interviews,
    visits,
    mentoring,
    behind,
    pace,
    met,
    twice,
    mentee,
    nothing,
    removed,
  };
}

/** A member's row in the table, by their last name (which holds the test's tag). */
export const rowOf = (page: Page, who: { lastName: string }): Locator =>
  main(page).getByRole("row").filter({ hasText: who.lastName });

/** The cell of a row under a column header (named as the requirement, or "Behind on"...). */
export async function cellAt(
  page: Page,
  row: Locator,
  header: string,
): Promise<Locator> {
  const all = (await headers(page)).map((h) => h.replace(/\s+/g, " "));
  const at = all.findIndex((h) => h === header || h.startsWith(`${header} `));
  expect(
    at,
    `a "${header}" column in ${all.join(" | ")}`,
  ).toBeGreaterThanOrEqual(0);
  return row.getByRole("cell").or(row.getByRole("rowheader")).nth(at);
}

/**
 * Opens Member progress (a term's slug in `?term=`). With a search, types it as
 * soon as the search field is there and reads the table once it is narrowed:
 * waiting for the whole table first, and counting its rows by role while it
 * still holds every member on record, costs seconds on each load.
 */
export async function openProgress(page: Page, search?: string, term?: string) {
  await page.goto(term ? `${PROGRESS}?term=${term}` : PROGRESS);
  if (!search) {
    await expect(main(page).getByRole("table")).toBeVisible();
    return;
  }
  await searchField(page).fill(search);
  // Every row left but the heading and the totals row holds the search, or the
  // table is gone because nobody matches. The rows are counted inside the page,
  // so the wait doesn't build the accessibility tree of a table that is still
  // full.
  await page.waitForFunction((text) => {
    const rows = [...document.querySelectorAll("main tr")];
    const unmatched = rows.filter(
      (row) =>
        !(row.textContent ?? "").toLowerCase().includes(text.toLowerCase()),
    );
    const nobody = (document.querySelector("main")?.textContent ?? "").includes(
      "Nothing matches these filters.",
    );
    return unmatched.length <= 2 && (rows.length > 0 || nobody);
  }, search);
}

/**
 * Chooses a filter's option: straight from the select on tablets and desktop,
 * and through the sheet "Filter" opens on phones. `option` may leave out the
 * count the option ends with ("Behind on something (188)").
 */
export async function chooseFilter(
  page: Page,
  label: "Show" | "Account type",
  option: string | RegExp,
) {
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: /^Filter/ }));
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await click(sheet.getByRole("combobox", { name: label, exact: true }));
    await click(page.getByRole("option", { name: option }));
    await click(
      sheet.getByRole("button", { name: /^Show \d[\d,]* members?$/ }),
    );
    await expect(sheet).toBeHidden();
    return;
  }
  await click(page.getByRole("combobox", { name: label, exact: true }));
  await click(page.getByRole("option", { name: option }));
}

/** Everything in the clipboard, split into its values. */
export async function clipboardValues(page: Page): Promise<string[]> {
  const text = await page.evaluate(() => navigator.clipboard.readText());
  return text
    .split(/[,;\n]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

/**
 * Presses a Copy button and returns what it put in the clipboard. The
 * clipboard is emptied first, so what's read can't be an earlier copy.
 */
export async function copyWith(page: Page, button: Locator) {
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await click(button);
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .not.toBe("");
  return clipboardValues(page);
}

/** A downloaded file, read the way a spreadsheet would. */
export async function readCsv(download: Download) {
  const csv = await readFile(await download.path(), "utf8");
  const [header, ...lines] = Papa.parse<string[]>(csv.replace(/^﻿/, ""), {
    skipEmptyLines: true,
  }).data;
  const rows = lines.map((cells) =>
    Object.fromEntries(header!.map((h, i) => [h, cells[i] ?? ""])),
  ) as Record<string, string>[];
  return {
    csv,
    header: header!,
    rows,
    row: (name: string | RegExp) =>
      rows.find((r) =>
        typeof name === "string"
          ? r.Member === name || r.Member?.includes(name)
          : name.test(r.Member ?? ""),
      ),
  };
}

/** The audit entries a member's downloads left, as one line of words each. */
export const auditedDownloads = async (action: string, memberId: string) =>
  (
    await query<{ summary: string; record_name: string }>(
      "select summary, record_name from audit_log where action = $1 and actor_member_id = $2",
      [action, memberId],
    )
  ).map((a) => `${a.summary} ${a.record_name}`);

/** A saved members report that lists only the members whose name holds `search`. */
export async function membersReport(
  by: { id: string },
  search: string,
  columns = ["name", "email"],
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
    const saved = await saveReport(
      getDb(),
      { memberId: by.id },
      {
        name: `Keys ${search}`,
        subject: "members",
        term: "current",
        columns,
        filters: {
          rows: [{ column: "name", condition: "contains", value: search }],
        },
        view: "table",
        shared: false,
      },
    );
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
    return saved.data.id;
  } finally {
    if (before === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = before;
  }
}
