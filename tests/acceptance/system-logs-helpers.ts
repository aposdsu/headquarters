import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { expect } from "../support/test";

// Seeding for the Logs page (/system/logs). Every e2e spec shares one seeded
// database that other specs also write into, so each test makes entries with
// words no other test uses (a tag in the message, email kind, job name or
// person's last name), narrows the tab by that tag and finds its rows by it.
//
// Entries are written the way the app's own recording leaves them. Assumed
// tables (this is the one place to change when the real ones are named):
//
//   error_log          id uuid, message text, location text,
//                      status text ('open' | 'fixed'), times int,
//                      first_seen_at, last_seen_at timestamptz,
//                      app_version text, page text
//   system_sign_in_log id uuid, at timestamptz,
//                      status text ('signed-in' | 'wrong-password' |
//                      'wrong-code' | 'locked-out'),
//                      system_admin_id uuid (null when no such admin),
//                      action text, device text
//   email_log          id uuid, at timestamptz,
//                      status text ('sent' | 'failed' | 'waiting'),
//                      kind text, recipients int, detail text,
//                      will_retry boolean
//   job_log            id uuid, at timestamptz,
//                      status text ('done' | 'failed' | 'waiting'),
//                      job text, tries int, detail text, will_retry boolean
//
// Changes are the audit log's rows (audit_log), seeded as system-admin
// entries the way system-page.spec.ts does.

export type Sql = {
  query: (
    text: string,
    params?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[] }>;
};

const client = (): Sql => getDb().$client as unknown as Sql;

export const ago = (days: number, from = new Date()) =>
  new Date(from.getTime() - days * 86_400_000).toISOString();

export type SeedError = {
  message: string;
  location?: string;
  status?: "open" | "fixed";
  times?: number;
  firstSeen?: string;
  lastSeen?: string;
  appVersion?: string;
  page?: string;
};

export async function seedError(e: SeedError, sql: Sql = client()) {
  const id = randomUUID();
  const last = e.lastSeen ?? new Date().toISOString();
  await sql.query(
    `insert into error_log (id, message, location, status, times, first_seen_at, last_seen_at, app_version, page)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      e.message,
      e.location ?? "app/events/page.tsx:42",
      e.status ?? "open",
      e.times ?? 1,
      e.firstSeen ?? last,
      last,
      e.appVersion ?? "a1b2c3d",
      e.page ?? "/events",
    ],
  );
  return id;
}

export type SeedSignIn = {
  adminId: string | null;
  status: "signed-in" | "wrong-password" | "wrong-code" | "locked-out";
  action?: string;
  device?: string;
  at?: string;
};

export async function seedSignIn(s: SeedSignIn, sql: Sql = client()) {
  const id = randomUUID();
  await sql.query(
    `insert into system_sign_in_log (id, at, status, system_admin_id, action, device)
     values ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      s.at ?? new Date().toISOString(),
      s.status,
      s.adminId,
      s.action ?? "Signed in",
      s.device ?? "Chrome on Windows",
    ],
  );
  return id;
}

export type SeedEmail = {
  kind: string;
  status: "sent" | "failed" | "waiting";
  recipients?: number;
  detail?: string;
  willRetry?: boolean;
  at?: string;
};

export async function seedEmail(e: SeedEmail, sql: Sql = client()) {
  const id = randomUUID();
  await sql.query(
    `insert into email_log (id, at, status, kind, recipients, detail, will_retry)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      e.at ?? new Date().toISOString(),
      e.status,
      e.kind,
      e.recipients ?? 1,
      e.detail ?? "",
      e.willRetry ?? false,
    ],
  );
  return id;
}

export type SeedJob = {
  job: string;
  status: "done" | "failed" | "waiting";
  tries?: number;
  detail?: string;
  willRetry?: boolean;
  at?: string;
};

export async function seedJob(j: SeedJob, sql: Sql = client()) {
  const id = randomUUID();
  await sql.query(
    `insert into job_log (id, at, status, job, tries, detail, will_retry)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      j.at ?? new Date().toISOString(),
      j.status,
      j.job,
      j.tries ?? 1,
      j.detail ?? "",
      j.willRetry ?? false,
    ],
  );
  return id;
}

/** A change in the audit log, by a system admin, with its own record name. */
export async function seedChange(
  record: string,
  at: string,
  sql: Sql = client(),
) {
  await sql.query(
    `insert into audit_log (at, actor_kind, actor_name, action, summary, record_type, record_id, record_name)
     values ($1, 'system-admin', 'Morgan Ellis', 'feature-switches.change', $2, 'feature-switch', $3, $4)`,
    [at, `Changed ${record}`, record, record],
  );
}

// --- reading the page -------------------------------------------------------

export const TABS = [
  "all",
  "changes",
  "errors",
  "sign-ins",
  "emails",
  "jobs",
] as const;
export type Tab = (typeof TABS)[number];

export const main = (page: Page) => page.getByRole("main");
export const table = (page: Page) => main(page).getByRole("table").first();
export const rowsOf = (page: Page, word: string) =>
  table(page).getByRole("row").filter({ hasText: word });
export const headerOf = (page: Page, name: string) =>
  table(page).getByRole("columnheader", { name: new RegExp(`^${name}\\b`) });
export const searchBox = (page: Page) =>
  main(page).getByRole("searchbox", { name: "Search" });

export async function openLogs(page: Page, tab?: Tab) {
  await page.goto(tab ? `/system/logs?tab=${tab}` : "/system/logs");
  await expect(
    main(page).getByRole("heading", { level: 1, name: "Logs" }),
  ).toBeVisible();
}

/** Opens a tab and narrows it to the entries a test made. */
export async function openNarrowed(page: Page, tab: Tab, word: string) {
  await openLogs(page, tab);
  await searchBox(page).fill(word);
  await expect(rowsOf(page, word).first()).toBeVisible();
}

export async function columnsOf(page: Page): Promise<string[]> {
  return (await table(page).getByRole("columnheader").allInnerTexts()).map(
    (h) => h.trim().split("\n")[0]!,
  );
}

/** A row's text under one column, found by the column's place in the header. */
export async function cellOf(page: Page, row: Locator, column: string) {
  const heads = await columnsOf(page);
  const at = heads.indexOf(column);
  expect(at, `column ${column} in ${heads.join(", ")}`).toBeGreaterThanOrEqual(
    0,
  );
  return (await row.getByRole("cell").nth(at).innerText()).trim();
}

/** Picks from one of the toolbar's selects, native or the app's own. */
export async function choose(page: Page, field: string, option: string) {
  const control = main(page).getByRole("combobox", { name: field });
  if ((await control.evaluate((el) => el.tagName)) === "SELECT") {
    await control.selectOption({ label: option });
    await expect
      .poll(() =>
        control.evaluate(
          (el) => (el as HTMLSelectElement).selectedOptions[0]?.label ?? "",
        ),
      )
      .toBe(option);
    return;
  }
  await control.click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(control).toContainText(option);
}

/** The label that shows a status in a row, which is not its Kind or Detail text. */
export const statusLabel = (row: Locator, status: string) =>
  row.getByText(status, { exact: true }).first();

/**
 * How a status label looks: its text color, and the border color of the
 * outline around it (null when the words sit in the cell with no outline).
 */
export async function look(label: Locator) {
  return label.evaluate((el) => {
    const color = getComputedStyle(el).color;
    for (
      let at: Element | null = el;
      at && !["TD", "TR", "LI"].includes(at.tagName);
      at = at.parentElement
    ) {
      const style = getComputedStyle(at);
      if (parseFloat(style.borderTopWidth) > 0) {
        return { color, border: style.borderTopColor as string | null };
      }
    }
    return { color, border: null as string | null };
  });
}
