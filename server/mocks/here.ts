import { getDb } from "../db/index.ts";
import { dailyTasks, handlers } from "../jobs/handlers.ts";
import { DELIVER_PATH } from "../jobs/outbox.ts";
import { appUrl, getQStash } from "../jobs/qstash.ts";
import { handleDeliver, handleSweep } from "../jobs/routes.ts";
import { SWEEP_PATH } from "../jobs/sweep-schedule.ts";
import { createMocks, type Mocks } from "./index.ts";

// This server's own mocks, on its own database. Load it only through load.ts.

let made: Mocks | undefined;

export const hqMocks = (): Mocks =>
  (made ??= createMocks({ db: getDb, callHQ }));

/** What the two job routes do with a call, without the network between. */
async function callHQ(request: Request): Promise<Response> {
  const deps = { db: getDb(), qstash: getQStash(), handlers };
  const { origin, pathname } = new URL(request.url);
  if (origin === new URL(appUrl("/")).origin) {
    if (pathname === DELIVER_PATH) return handleDeliver(request, deps);
    if (pathname === SWEEP_PATH)
      return handleSweep(request, { ...deps, tasks: dailyTasks });
  }
  return new Response("Not found", { status: 404 });
}
