import { getDb } from "@/server/db";
import { dailyTasks, handlers } from "@/server/jobs/handlers";
import { getQStash } from "@/server/jobs/qstash";
import { handleSweep } from "@/server/jobs/routes";

export { handleSweep };

// QStash's schedule calls this once a day at 6:00 am chapter time (docs/adr/0005).
export function POST(request: Request) {
  return handleSweep(request, {
    db: getDb(),
    qstash: getQStash(),
    handlers,
    tasks: dailyTasks,
  });
}
