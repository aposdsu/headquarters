// Helpers for the spreadsheet import specs. Every test makes its own officer
// and its own people, with names and addresses no other test uses, so parallel
// tests never share anything and nothing seeded is changed.
//
// Assumed markup (the tests find things by role and visible text):
// - the page is /members/import, one page for the four steps, each with the
//   step indicator's text ("Step 2 of 4") and the step's name as its title:
//   "Choose a file", "Match columns", "Check the preview" and, once the people
//   are imported, a box saying "N people imported";
// - the green button names the next step: "Match columns" on the first,
//   "Preview import" on the second, "Import N people" on the third;
// - the file field is a file input labelled "Choose a file";
// - each file column has a select named after the column, offering "Name",
//   "Email" and "Don't import" (native or one that opens a list of options);
// - the preview holds the person's name (or email) and a result label in each
//   row, with the tabs "All", "Ready" and "Won't import": a table on tablet
//   and desktop, a list of rows in a box on phones.
import { randomUUID } from "node:crypto";
import type { Locator, Page, Request } from "@playwright/test";
import pg from "pg";
import { getDb } from "../../server/db/index.ts";
import { expect } from "../support/test";
import { click } from "./shell-helpers";

export const IMPORT = "/members/import";

/** A CSV as text: every cell quoted only when it has to be. */
export function csv(rows: string[][]): string {
  const cell = (v: string) =>
    /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** A file as the browser's file chooser gets it. */
export const csvFile = (
  text: string,
  name = `people-${randomUUID().slice(0, 8)}.csv`,
) => ({
  name,
  mimeType: "text/csv",
  buffer: Buffer.from(text, "utf8"),
});

export const main = (page: Page) => page.getByRole("main");

/** Opens the import page on its first step. */
export async function openImport(page: Page) {
  await page.goto(IMPORT);
  await expectStep(page, 1, "Choose a file");
}

/** The step indicator's words and the step's title. */
export async function expectStep(page: Page, step: number, title: string) {
  await expect(page.getByText(`Step ${step} of 4`)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: title, level: 1 }),
  ).toBeVisible();
}

/** Chooses a file in the file field (the same field on a phone and on a desktop). */
export async function chooseFile(page: Page, file: ReturnType<typeof csvFile>) {
  await page.getByLabel("Choose a file").setInputFiles(file);
}

/** Presses the green button that names the next step. */
export async function next(page: Page, name: string | RegExp) {
  await click(page.getByRole("button", { name }));
}

/** The select for one file column. */
export const columnSelect = (page: Page, column: string): Locator =>
  main(page).getByRole("combobox", { name: column, exact: true });

/** What a select shows as chosen, whether it is a native one or a list that opens. */
export async function selectedLabel(control: Locator): Promise<string> {
  return control.evaluate((el) =>
    el.tagName === "SELECT"
      ? ((el as HTMLSelectElement).selectedOptions[0]?.textContent ?? "").trim()
      : (el.textContent ?? "").trim(),
  );
}

/**
 * A select's choice, read again until it settles: a step's selects are filled
 * in just after the step shows, so one read can catch the first draw. Ends in
 * the matcher: `await settledLabel(select).toBe("Name")`.
 */
export const settledLabel = (control: Locator, message?: string) =>
  expect.poll(() => selectedLabel(control).catch(() => ""), { message });

/** Matches a file column to one of HQ's fields: "Name", "Email" or "Don't import". */
export async function matchColumn(page: Page, column: string, field: string) {
  const control = columnSelect(page, column);
  if ((await control.evaluate((el) => el.tagName)) === "SELECT") {
    await control.selectOption({ label: field });
    return;
  }
  await click(control);
  await click(page.getByRole("option", { name: field, exact: true }));
}

/** Presses a button and waits for the reply to the action it sends from `path`. */
export async function pressAndAwaitReply(
  page: Page,
  path: string,
  name: string,
) {
  // Fails at once, naming the button, if the page isn't on the step that has it.
  await expect(page.getByRole("button", { name })).toBeVisible();
  const [reply] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "POST" && new URL(r.url()).pathname === path,
    ),
    next(page, name),
  ]);
  return reply;
}

/**
 * Presses a button whose action has to renew the cookie that caches the signed
 * in session, as the first action does once that cookie has run out (it lasts a
 * few minutes). Next's router then fetches the page again.
 */
export async function pressRenewingSession(
  page: Page,
  path: string,
  name: string,
) {
  await page.context().clearCookies({ name: /session_data/ });
  const reply = await pressAndAwaitReply(page, path, name);
  expect(
    await reply.headerValue("set-cookie"),
    "the action renewed the session's cached cookie",
  ).toContain("session_data");
}

/**
 * Holds every fetch the page at `path` makes of itself, so it is certainly
 * still unanswered while the test goes on. Returns a function that lets them
 * through and waits until each is over: answered, failed, or dropped because
 * the page started loading a new document.
 */
export async function holdPageFetches(page: Page, path: string) {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const held: Promise<void>[] = [];
  await page.route(
    (url) => url.pathname === path && url.searchParams.has("_rsc"),
    async (route) => {
      // Listened for from the start: a fetch can be dropped while it is held,
      // and then its response never arrives and never fails either.
      const fetched = route.request();
      held.push(
        new Promise<void>((resolve) => {
          const ended = (r: Request) => {
            if (r === fetched) resolve();
          };
          page.on("requestfinished", ended);
          page.on("requestfailed", ended);
          page.on("request", (r) => {
            if (r.isNavigationRequest() && r.frame() === page.mainFrame())
              resolve();
          });
        }),
      );
      await gate;
      await route.continue();
    },
  );
  return async () => {
    open();
    await Promise.all(held);
  };
}

/** Marks the document that is open now, to tell it from a reloaded one. */
export async function markDocument(page: Page) {
  await page.evaluate(() => {
    document.documentElement.dataset.sameDocument = "yes";
  });
}

export const expectSameDocument = (page: Page) =>
  expect(page.locator("html"), "the page wasn't reloaded").toHaveAttribute(
    "data-same-document",
    "yes",
  );

/** Waits until React has taken over an element, so that using it reaches the page. */
export async function expectHydrated(target: Locator) {
  await expect
    .poll(
      () =>
        target.evaluate((el) =>
          Object.keys(el).some((key) => key.startsWith("__reactProps$")),
        ),
      { message: "the page has hydrated the control" },
    )
    .toBe(true);
}

/**
 * The first step with nothing chosen: its own address, a file field, no file
 * that was chosen before, a submit button that can be pressed and no button
 * that would save. Soft, so a test goes on to show what else is wrong.
 */
export async function expectEmptyFirstStep(
  page: Page,
  {
    path,
    steps,
    submit,
    oldFile,
  }: { path: string; steps: number; submit: string; oldFile: string },
) {
  await expect.soft(page.getByText(`Step 1 of ${steps}`)).toBeVisible();
  await expect.soft(page).toHaveURL(new RegExp(`${path}$`));
  await expect.soft(page.getByLabel("Choose a file")).toHaveCount(1);
  await expect.soft(main(page).getByText(oldFile)).toHaveCount(0);
  await expect.soft(page.getByRole("button", { name: submit })).toBeEnabled();
  await expect
    .soft(page.getByRole("button", { name: /^(Import|Update) \d/ }))
    .toHaveCount(0);
}

/**
 * Takes the lock an import holds while it saves, from a connection of the
 * test's own, so previews and imports wait as they would behind one that is
 * still saving. It is one lock for the whole database, so only a spec that
 * runs alone may use this. Returns a function that lets go.
 */
export async function holdImportLock() {
  const client = new pg.Client({
    connectionString: process.env.DATABASE_URL,
  });
  // The database drops a forgotten lock by closing the connection, which
  // mustn't take the test process with it.
  client.on("error", () => {});
  await client.connect();
  await client.query("set idle_in_transaction_session_timeout = '90s'");
  await client.query("begin");
  await client.query("select pg_advisory_xact_lock(hashtext('people-import'))");
  let held = true;
  return async () => {
    if (!held) return;
    held = false;
    await client.end();
  };
}

/**
 * A preview row, found by text it holds: the person's name, or their email.
 * A table row on tablet and desktop, a list item on phones.
 */
export const previewRow = (page: Page, text: string): Locator =>
  main(page)
    .getByRole("row")
    .or(main(page).getByRole("listitem"))
    .filter({ hasText: text })
    .first();

/** Goes through the first two steps with a file whose columns need no matching by hand. */
export async function toPreview(page: Page, file: ReturnType<typeof csvFile>) {
  await chooseFile(page, file);
  await next(page, "Match columns");
  await expectStep(page, 2, "Match columns");
  await next(page, "Preview import");
  await expectStep(page, 3, "Check the preview");
}

/** Every table in the database that has the text somewhere in a row. */
export async function tablesHolding(text: string): Promise<string[]> {
  const db = getDb();
  const { rows: tables } = await db.$client.query<{ tablename: string }>(
    "select tablename from pg_tables where schemaname = 'public'",
  );
  const found: string[] = [];
  for (const { tablename } of tables) {
    const { rows } = await db.$client.query<{ n: number }>(
      `select count(*)::int as n from "${tablename}" as r where r::text ilike $1`,
      [`%${text.replace(/[\\%_]/g, "\\$&")}%`],
    );
    if (rows[0]!.n > 0) found.push(tablename);
  }
  return found;
}

/** The member's email as saved, or undefined when there is no such member. */
export async function memberWithName(firstName: string, lastName: string) {
  const { rows } = await getDb().$client.query<{
    id: string;
    email: string | null;
  }>("select id, email from members where first_name = $1 and last_name = $2", [
    firstName,
    lastName,
  ]);
  return rows;
}

/** How many invitations a member has. */
export async function invitationCount(memberId: string) {
  const { rows } = await getDb().$client.query<{ n: number }>(
    "select count(*)::int as n from invitations where member_id = $1",
    [memberId],
  );
  return rows[0]!.n;
}

/** The account types a member has, by term. */
export async function accountTypesOf(memberId: string) {
  const { rows } = await getDb().$client.query<{
    account_type_id: string;
    term_id: string;
  }>(
    "select account_type_id, term_id from member_account_types where member_id = $1",
    [memberId],
  );
  return rows;
}

/** The kinds of outbox work that mention a member's invitation. */
export async function queuedKindsFor(memberId: string): Promise<string[]> {
  const { rows } = await getDb().$client.query<{ kind: string }>(
    `select o.kind from outbox o
       join invitations i on o.payload::text like '%' || i.id::text || '%'
      where i.member_id = $1`,
    [memberId],
  );
  return rows.map((r) => r.kind);
}

/** Imports people through the screens, from a file with the columns Name and Email, and stops on the Done step. */
export async function importThroughTheScreens(
  page: Page,
  people: { name: string; email: string }[],
) {
  await openImport(page);
  const text = csv([
    ["Name", "Email"],
    ...people.map((p) => [p.name, p.email]),
  ]);
  await toPreview(page, csvFile(text));
  // One person reads "Import 1 person" and "1 person imported".
  const noun = people.length === 1 ? "person" : "people";
  await next(page, `Import ${people.length} ${noun}`);
  await expect(
    page.getByText(`${people.length} ${noun} imported`),
  ).toBeVisible();
}
