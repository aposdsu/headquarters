import { deleteOldReports } from "../../message-reports.ts";
import { reportGoneJob } from "../../messages/jobs.ts";
import { MESSAGES_REPORT_GONE } from "../../messages/queue.ts";
import type { Work } from "../handlers.ts";
import { deliverSoon } from "../outbox.ts";

export default {
  handlers: {
    // Has the messages service delete what it kept for a report.
    [MESSAGES_REPORT_GONE]: reportGoneJob,
  },
  daily: [
    // Reports made 12 months ago or more.
    {
      order: 37,
      task: async ({ db, qstash }) => {
        if ((await deleteOldReports(db)) > 0) await deliverSoon(qstash);
      },
    },
  ],
} satisfies Work;
