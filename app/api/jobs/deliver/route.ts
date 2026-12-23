import { getDb } from "@/server/db";
import { handlers } from "@/server/jobs/handlers";
import { getQStash } from "@/server/jobs/qstash";
import { handleDeliver } from "@/server/jobs/routes";

export { handleDeliver };

// The seconds Vercel lets it run. ROUTE_LIMIT_MS in server/jobs/outbox.ts
// says the same, and has to change with it.
export const maxDuration = 300;

// QStash calls this to carry out queued work: each queued side effect (email,
// calendar change, push) is delivered here, and QStash retries if this fails.
export function POST(request: Request) {
  return handleDeliver(request, { db: getDb(), qstash: getQStash(), handlers });
}
