import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { BACKUP_SCHEDULE_UTC, nextBackupAt } from "../../server/backups.ts";

it("matches the backup workflow's schedule", () => {
  const workflow = readFileSync(".github/workflows/backup.yml", "utf8");
  const cron = /cron:\s*"(\d+) (\d+) \* \* \*"/.exec(workflow);
  expect(cron, "the backup workflow runs once a day").not.toBeNull();
  expect({ hour: Number(cron![2]), minute: Number(cron![1]) }).toEqual(
    BACKUP_SCHEDULE_UTC,
  );
});

it("is later the same day before the scheduled time", () => {
  expect(nextBackupAt(new Date("2027-01-04T08:00:00.000Z")).toISOString()).toBe(
    "2027-01-04T10:17:00.000Z",
  );
});

it("is the next day at and after the scheduled time", () => {
  expect(nextBackupAt(new Date("2027-01-04T10:17:00.000Z")).toISOString()).toBe(
    "2027-01-05T10:17:00.000Z",
  );
  expect(nextBackupAt(new Date("2027-01-31T23:59:00.000Z")).toISOString()).toBe(
    "2027-02-01T10:17:00.000Z",
  );
});
