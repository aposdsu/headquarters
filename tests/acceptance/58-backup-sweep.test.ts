// Acceptance tests for ticket #58, criterion 4: the daily sweep reports a
// backup older than 48 hours (or no backup at all) to error tracking.
// Project modules are loaded with load() so a missing module fails only the
// test that needs it. "Now" is pinned to 2027-02-10T20:00Z.
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* reported by the test itself */
  }
  while (open.length) await open.pop()!.close();
});

const NOW = new Date("2027-02-10T20:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

async function world(backupAges: number[]) {
  (await load("@root/server/clock.ts")).pinClock(NOW);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const t = await createTestDb();
  open.push(t);
  for (const [i, h] of backupAges.entries()) {
    await t.client.query(
      "insert into backups (object_key, finished_at) values ($1, $2)",
      [`nightly-${i}.sql.gpg`, hoursAgo(h).toISOString()],
    );
  }
  const reported: unknown[] = [];
  const errors = { captureException: (e: unknown) => void reported.push(e) };
  const { checkBackupAge } = await load("@root/server/backups.ts");
  const run = () => checkBackupAge(errors)({ db: t.db, qstash: null });
  return { ...t, reported, run };
}

describe("Backup check in the daily sweep (criterion 4)", () => {
  it("Confirm the schema exports a backups table", async () => {
    const s = await load("@root/server/db/schema.ts");
    expect(s.backups).toBeDefined();
  });

  it("Confirm newestBackupAt returns the newest backup's finish time", async () => {
    const w = await world([100, 5, 30]);
    const { newestBackupAt } = await load("@root/server/backups.ts");
    expect((await newestBackupAt(w.db)).getTime()).toBe(hoursAgo(5).getTime());
  });

  it("Confirm newestBackupAt returns null when there is no backup", async () => {
    const w = await world([]);
    const { newestBackupAt } = await load("@root/server/backups.ts");
    expect(await newestBackupAt(w.db)).toBeNull();
  });

  it("Confirm a newest backup older than 48 hours is reported to error tracking once", async () => {
    const w = await world([49, 72]);
    await expect(w.run()).resolves.toBeUndefined();
    expect(w.reported).toHaveLength(1);
  });

  it("Confirm no backup at all is reported to error tracking once", async () => {
    const w = await world([]);
    await expect(w.run()).resolves.toBeUndefined();
    expect(w.reported).toHaveLength(1);
  });

  it("Confirm a newest backup 47 hours old reports nothing", async () => {
    const w = await world([47]);
    await w.run();
    expect(w.reported).toHaveLength(0);
  });

  it("Confirm a newest backup exactly 48 hours old reports nothing", async () => {
    const w = await world([48]);
    await w.run();
    expect(w.reported).toHaveLength(0);
  });

  it("Confirm an old backup does not matter when a newer one is recent", async () => {
    const w = await world([200, 2]);
    await w.run();
    expect(w.reported).toHaveLength(0);
  });

  it("Confirm the real daily sweep's task list includes the backup check", async () => {
    const { dailyTasks } = await load("@root/server/jobs/handlers.ts");
    expect(dailyTasks.length).toBeGreaterThan(0);
    // The real list holds a closure over the live error client, which a test
    // can't observe, so check the wiring in the source.
    const src = readFileSync(
      new URL("../../server/jobs/handlers.ts", import.meta.url),
      "utf8",
    );
    expect(src).toMatch(/checkBackupAge\s*\(/);
  });
});
