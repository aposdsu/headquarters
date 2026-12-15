import { getDb } from "@/server/db";
import { handlers } from "@/server/jobs/handlers";
import { getQStash } from "@/server/jobs/qstash";
import { handleDeliver } from "@/server/jobs/routes";

export { handleDeliver };

// QStash calls this to carry out queued work: each queued side effect (email,
// calendar change, push) is delivered here, and QStash retries if this fails.
export function POST(request: Request) {
  return handleDeliver(request, { db: getDb(), qstash: getQStash(), handlers });
}
