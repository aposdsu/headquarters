import { getDb } from "@/server/db";
import { handlers } from "@/server/jobs/handlers";
import { getQStash } from "@/server/jobs/qstash";
import { handleDeliver } from "@/server/jobs/routes";

export { handleDeliver };

// QStash calls this to carry out queued work (docs/adr/0005).
export function POST(request: Request) {
  return handleDeliver(request, { db: getDb(), qstash: getQStash(), handlers });
}
