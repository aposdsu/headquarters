import { getDb } from "@/server/db";
import { dailyTasks, handlers } from "@/server/jobs/handlers";
import { getQStash } from "@/server/jobs/qstash";
import { handleSweep } from "@/server/jobs/routes";

export { handleSweep };

// The seconds Vercel lets it run. ROUTE_LIMIT_MS in server/jobs/outbox.ts
// says the same, and has to change with it.
export const maxDuration = 300;

// QStash's schedule calls this once a day at 6:00 am chapter time, so scheduled
// work wakes the database at one fixed hour.
export function POST(request: Request) {
  return handleSweep(request, {
    db: getDb(),
    qstash: getQStash(),
    handlers,
    tasks: dailyTasks,
  });
}
