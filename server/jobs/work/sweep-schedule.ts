import { getQStashSchedules } from "../qstash.ts";
import { createSweepScheduleHandler } from "../sweep-schedule.ts";
import type { Work } from "../handlers.ts";

export default {
  handlers: {
    "sweep-schedule": createSweepScheduleHandler(getQStashSchedules),
  },
} satisfies Work;
