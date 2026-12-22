// The migration that adds the remaining tables applies to a database that was
// migrated up to the previous version and already holds rows, and to an empty
// one. It is found by the table it creates, not by its number. "The previous
// version" is built with drizzle-orm's own migrator, which runs only the
// numbered migrations the journal lists; everything after that is applied the
// way db:migrate applies it, so the later, timestamped migrations run too.
// Vitest integration tests (PGlite).
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyMigrations } from "../../scripts/migrations.ts";
import { insert, make, one, rows, type Client } from "./schema-helpers.ts";

const migrations = path.join(import.meta.dirname, "../../drizzle");
const MARKER = "event_attendance_decisions";

const NEW_TABLES = [
  "event_attendance_decisions",
  "event_guests",
  "event_waitlist",
  "event_links",
  "event_cars",
  "event_chair_credits",
  "event_car_riders",
  "event_minutes",
  "calendar_audiences",
  "calendar_editors",
  "subscribed_calendar_events",
  "task_form_sections",
  "task_questions",
  "task_submissions",
  "position_transitions",
  "member_preferences",
  "saved_filters",
  "saved_reports",
  "budgets",
  "budget_audiences",
  "store_items",
  "store_item_sizes",
  "store_orders",
  "announcement_dismissals",
  "group_emails",
  "group_email_audiences",
  "push_subscriptions",
  "shared_file_folders",
  "shared_file_stars",
];

const NEW_COLUMNS: Record<string, string[]> = {
  dues_payments: ["dues_term_id", "fee_id", "late_fee_term_id"],
  events: [
    "reminder",
    "closed_by_member_id",
    "close_approved_at",
    "close_approved_by_member_id",
    "guest_answers_read_at",
    "link_id",
    "offers_typed_code",
  ],
  credits: ["event_id", "source"],
  event_check_ins: ["photo_file_id"],
  calendars: [
    "subscribed_google_id",
    "google_name",
    "sync_token",
    "read_at",
    "read_failed_at",
  ],
  tasks: ["dues_term_id", "delete_uploads", "approver_member_id"],
  ledger_entries: ["budget_id"],
  announcements: [
    "banner_text",
    "banner_tone",
    "banner_from",
    "banner_until",
    "popup_title",
    "popup_text",
    "popup_from",
    "popup_until",
  ],
  shared_files: [
    "thumbnail_file_id",
    "unavailable_at",
    "checked_at",
    "uploaded",
    "slug",
    "folder_id",
    "starred_for_everyone_by_member_id",
    "starred_for_everyone_at",
  ],
};

type Entry = { tag: string };

function journal(): { raw: Record<string, unknown>; entries: Entry[] } {
  const raw = JSON.parse(
    readFileSync(path.join(migrations, "meta/_journal.json"), "utf8"),
  );
  return { raw, entries: raw.entries };
}

/** The position, in journal order, of the migration that creates the marker table. */
function markerIndex(): number {
  const { entries } = journal();
  const index = entries.findIndex((e) =>
    new RegExp(`create table\\s+"?${MARKER}"?`, "i").test(
      readFileSync(path.join(migrations, `${e.tag}.sql`), "utf8"),
    ),
  );
  if (index < 0) {
    throw new Error(
      `No migration creates the ${MARKER} table. The remaining tables must be added by a new migration.`,
    );
  }
  return index;
}

let wasm: {
  pgliteWasmModule: WebAssembly.Module;
  initdbWasmModule: WebAssembly.Module;
};
const opened: PGlite[] = [];
const folders: string[] = [];

async function emptyDb(): Promise<PGlite> {
  const client = await PGlite.create(wasm);
  opened.push(client);
  return client;
}

async function applyUpTo(client: PGlite, count: number) {
  const folder = mkdtempSync(path.join(tmpdir(), "hq-migrations-"));
  folders.push(folder);
  cpSync(migrations, folder, { recursive: true });
  const { raw, entries } = journal();
  writeFileSync(
    path.join(folder, "meta/_journal.json"),
    JSON.stringify({ ...raw, entries: entries.slice(0, count) }),
  );
  await migrate(drizzle({ client }), { migrationsFolder: folder });
}

async function applyAll(client: PGlite) {
  await applyMigrations(drizzle({ client }), migrations);
}

beforeAll(async () => {
  const dist = path.dirname(
    fileURLToPath(import.meta.resolve("@electric-sql/pglite")),
  );
  const compile = async (file: string) =>
    WebAssembly.compile(await readFile(path.join(dist, file)));
  wasm = {
    pgliteWasmModule: await compile("pglite.wasm"),
    initdbWasmModule: await compile("initdb.wasm"),
  };
});

afterAll(async () => {
  for (const client of opened) await client.close().catch(() => {});
  for (const folder of folders)
    rmSync(folder, { recursive: true, force: true });
});

describe("The migration that adds the remaining tables", () => {
  it("Confirm one migration creates every new table", () => {
    const index = markerIndex();
    const sql = readFileSync(
      path.join(migrations, `${journal().entries[index].tag}.sql`),
      "utf8",
    );
    const missing = NEW_TABLES.filter(
      (t) => !new RegExp(`create table\\s+"?${t}"?`, "i").test(sql),
    );
    expect(missing, "tables the migration doesn't create").toEqual([]);
  });

  it("Confirm it applies to a database migrated from the previous version, keeping every row and filling the new columns' defaults", async () => {
    const index = markerIndex();
    const client = await emptyDb();
    await applyUpTo(client, index);

    // Rows in every existing table the migration changes.
    const db = client as unknown as Client;
    const term = await make.term(db);
    const requirement = await make.requirement(db, term);
    const member = await make.member(db);
    const event = await make.event(db);
    const editorCalendar = await make.calendar(db);
    const otherCalendar = await make.calendar(db);
    const editorRole = (await insert(db, "roles", { name: "Event editors" }))
      .id;
    await insert(db, "role_permissions", {
      role_id: editorRole,
      permission: "create-events",
    });
    // The starter Chair role already holds the permission from an earlier migration.
    const chairRole = (
      await one(db, "select id from roles where name = 'Chair'")
    ).id;
    expect(
      await rows(
        db,
        "select 1 from role_permissions where role_id = $1 and permission = 'create-events'",
        [chairRole],
      ),
    ).toHaveLength(1);
    const otherRole = (await insert(db, "roles", { name: "Money only" })).id;
    await insert(db, "role_permissions", {
      role_id: otherRole,
      permission: "manage-dues-and-fees",
    });
    const closedEvent = await make.event(db, {
      closed_at: "2100-01-01T12:00:00Z",
    });
    await insert(db, "event_check_ins", {
      event_id: event,
      member_id: member,
      method: "qr",
    });
    const credit = await insert(db, "credits", {
      requirement_id: requirement,
      term_id: term,
      member_id: member,
      amount: 90,
    });
    const calendar = await make.calendar(db);
    const task = await make.task(db, term);
    const accountType = await make.accountType(db);
    await insert(db, "dues_terms", { term_id: term, due_on: "2100-02-01" });
    await insert(db, "dues_amounts", {
      term_id: term,
      account_type_id: accountType,
      cents: 8500,
    });
    const entry = await insert(db, "ledger_entries", {
      direction: "out",
      cents: 2500,
      entered_on: "2100-03-01",
      category: "Supplies",
      note: "Paper",
    });
    const announcement = await insert(db, "announcements", {
      posted_by: member,
      text: "Hello",
      audience: { kind: "everyone" },
    });
    await insert(db, "google_connections", {
      account: "sending",
      email: "hq@example.com",
      refresh_token: "token",
      scopes: ["mail"],
    });
    const sharedFile = await make.sharedFile(db);

    // Read before migrating: the latest migration removes create-events.
    const holders = (
      await rows(
        db,
        "select rp.role_id from role_permissions rp join roles r on r.id = rp.role_id where rp.permission = 'create-events' and r.name <> 'Chair'",
      )
    )
      .map((r) => r.role_id)
      .sort();

    await applyAll(client);

    expect(
      (await one(db, "select * from events where id = $1", [event])).title,
    ).toBeTruthy();
    expect(
      await one(
        db,
        "select closed_by_member_id, link_id, guest_answers_read_at from events where id = $1",
        [event],
      ),
    ).toEqual({
      closed_by_member_id: null,
      link_id: null,
      guest_answers_read_at: null,
    });
    // Every calendar that isn't read from Google starts with one editor row
    // for each role that holds the permission to create events, except the
    // role named Chair, whose members edit only their own events.
    expect(holders).toContain(editorRole);
    expect(holders).not.toContain(chairRole);
    // No role holds create-events any more; calendar editors replaced it.
    expect(
      await rows(
        db,
        "select 1 from role_permissions where permission = 'create-events'",
      ),
    ).toHaveLength(0);
    for (const calendar of [editorCalendar, otherCalendar]) {
      const editors = await rows(
        db,
        "select role_id, group_id, position_id, member_id from calendar_editors where calendar_id = $1",
        [calendar],
      );
      expect(editors.map((r) => r.role_id).sort()).toEqual(holders);
      for (const row of editors) {
        expect([row.group_id, row.position_id, row.member_id]).toEqual([
          null,
          null,
          null,
        ]);
      }
    }
    expect(
      await rows(db, "select 1 from calendar_editors where role_id = $1", [
        otherRole,
      ]),
    ).toHaveLength(0);
    expect(
      await rows(db, "select 1 from calendar_editors where role_id = $1", [
        chairRole,
      ]),
    ).toHaveLength(0);

    // An event closed before the migration comes out approved when it closed.
    expect(
      await one(
        db,
        "select close_approved_at = closed_at as approved_with_close, close_approved_by_member_id from events where id = $1",
        [closedEvent],
      ),
    ).toEqual({
      approved_with_close: true,
      close_approved_by_member_id: null,
    });
    expect(
      (
        await one(db, "select close_approved_at from events where id = $1", [
          event,
        ])
      ).close_approved_at,
    ).toBeNull();
    expect(
      (
        await one(
          db,
          "select method from event_check_ins where event_id = $1",
          [event],
        )
      ).method,
    ).toBe("qr");
    expect(
      await one(
        db,
        "select amount, source, event_id from credits where id = $1",
        [credit.id],
      ),
    ).toEqual({ amount: 90, source: "hand", event_id: null });
    expect(
      await one(
        db,
        "select name, subscribed_google_id, sync_token from calendars where id = $1",
        [calendar],
      ),
    ).toMatchObject({ subscribed_google_id: null, sync_token: null });
    expect(
      await one(
        db,
        "select how, delete_uploads, dues_term_id, approver_member_id from tasks where id = $1",
        [task],
      ),
    ).toEqual({
      how: "tick",
      delete_uploads: "after-approval",
      dues_term_id: null,
      approver_member_id: null,
    });
    expect(
      (
        await one(db, "select cents from dues_amounts where term_id = $1", [
          term,
        ])
      ).cents,
    ).toBe(8500);
    expect(
      (
        await one(db, "select budget_id from ledger_entries where id = $1", [
          entry.id,
        ])
      ).budget_id,
    ).toBeNull();
    expect(
      await one(
        db,
        "select banner_text, popup_text from announcements where id = $1",
        [announcement.id],
      ),
    ).toEqual({ banner_text: null, popup_text: null });
    expect(
      (await one(db, "select account from google_connections")).account,
    ).toBe("sending");
    expect(
      await one(
        db,
        "select uploaded, slug, folder_id, unavailable_at from shared_files where id = $1",
        [sharedFile],
      ),
    ).toEqual({
      uploaded: false,
      slug: null,
      folder_id: null,
      unavailable_at: null,
    });
  });

  it("Confirm it applies to an empty database and creates every new table and column", async () => {
    const client = await emptyDb();
    await applyAll(client);
    const db = client as unknown as Client;

    const tables = (
      await rows(
        db,
        "select table_name from information_schema.tables where table_schema = 'public'",
      )
    ).map((r) => r.table_name);
    expect(NEW_TABLES.filter((t) => !tables.includes(t))).toEqual([]);

    const columns = (
      await rows(
        db,
        "select table_name || '.' || column_name as name from information_schema.columns where table_schema = 'public'",
      )
    ).map((r) => r.name);
    const expected = Object.entries(NEW_COLUMNS).flatMap(([table, list]) =>
      list.map((column) => `${table}.${column}`),
    );
    expect(expected.filter((name) => !columns.includes(name))).toEqual([]);
  });
});
