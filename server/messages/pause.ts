import type { Database } from "../db/index.ts";
import type { Handler } from "../jobs/outbox.ts";
import { getQStash } from "../jobs/qstash.ts";
import { scheduleJob } from "../jobs/schedule.ts";
import { MessagesPaused } from "./service.ts";

// While the messages service is paused at its daily limit, HQ's work for it
// waits. Waiting work goes out with the next delivery, whenever that is, so one
// is booked for the moment the limit starts again.

export const MESSAGES_RESET = "messages-reset";

/** At the reset, and once more in case Cloudflare is a little late. */
const MINUTES_AFTER = [0, 15];

/** Once for each time, however many jobs find the service paused. */
async function bookDelivery(db: Database, until: Date): Promise<void> {
  for (const minutes of MINUTES_AFTER) {
    const due = new Date(until.getTime() + minutes * 60_000);
    await scheduleJob(db, getQStash(), {
      key: `${MESSAGES_RESET}:${due.toISOString()}`,
      kind: MESSAGES_RESET,
      payload: {},
      timing: "deadline",
      due,
    });
  }
}

/** A job for the service that goes out again at the reset when it's paused. */
export const orAtTheReset =
  (handler: Handler): Handler =>
  async (work) => {
    try {
      await handler(work);
    } catch (error) {
      if (error instanceof MessagesPaused)
        await bookDelivery(work.db, error.until);
      throw error;
    }
  };

/** Nothing of its own to do: the delivery it brings carries out what waited. */
export const resetJob: Handler = async () => {};
