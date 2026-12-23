import { getChapterSettings } from "../chapter-settings.ts";
import type { Database } from "../db/index.ts";
import type { Handler } from "./outbox.ts";
import { appUrl, getQStash } from "./qstash.ts";
import { handOverJobs } from "./schedule.ts";

// The daily sweep's QStash schedule: one schedule, 6:00 am in
// the chapter's time zone. The production build sets it (scripts/
// qstash-schedule.ts), and changing the chapter's time zone moves it through
// the outbox.

export const SWEEP_SCHEDULE_ID = "daily-sweep";
export const SWEEP_PATH = "/api/jobs/sweep";

type Schedule = { scheduleId: string; destination: string; cron: string };

/** QStash's schedules, the parts HQ uses. `create` overwrites the same id. */
export type QStashSchedules = {
  list(): Promise<Schedule[]>;
  create(schedule: Schedule): Promise<void>;
  delete(scheduleId: string): Promise<void>;
};

/** 6:00 am in `timeZone`. QStash follows the zone's daylight saving changes. */
export function sweepCron(timeZone: string): string {
  return `CRON_TZ=${timeZone} 0 6 * * *`;
}

/**
 * Points the sweep schedule at the chapter's current time zone, and deletes
 * any other schedule calling the sweep, so exactly one does. Safe to repeat.
 */
export async function syncSweepSchedule(
  db: Database,
  schedules: QStashSchedules,
): Promise<void> {
  const { timeZone } = await getChapterSettings(db);
  const destination = appUrl(SWEEP_PATH);
  await schedules.create({
    scheduleId: SWEEP_SCHEDULE_ID,
    destination,
    cron: sweepCron(timeZone),
  });
  for (const s of await schedules.list()) {
    if (s.destination === destination && s.scheduleId !== SWEEP_SCHEDULE_ID) {
      await schedules.delete(s.scheduleId);
    }
  }
}

/**
 * The outbox handler that moves the schedule after a time zone change, then
 * hands over the jobs due before the next sweep, since the change only saved
 * their new times. With no QStash it throws, so the row waits until QStash is
 * set up.
 */
export function createSweepScheduleHandler(
  getSchedules: () => QStashSchedules | null,
  qstash = getQStash,
): Handler {
  return async ({ db }) => {
    const schedules = getSchedules();
    if (!schedules) throw new Error("QStash isn't set up.");
    await syncSweepSchedule(db, schedules);
    await handOverJobs(db, qstash());
  };
}
