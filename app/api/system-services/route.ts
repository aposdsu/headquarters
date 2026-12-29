import { z } from "zod";
import { getDb } from "@/server/db";
import { SERVICE_SLUGS } from "@/server/services/list";
import { readService } from "@/server/services/readings";
import { isSameOrigin } from "@/server/same-origin";
import { systemAdminVisit } from "@/server/system-admin";

const Body = z.object({
  service: z.enum(SERVICE_SLUGS),
  /** Refresh: ask even a service that answered moments ago. */
  refresh: z.boolean().default(false),
});

/**
 * Reads one service for a Services page, for the system admin only. One
 * request each, so every service answers in its own time and none waits for
 * the slowest. Anyone else gets not found.
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new Response(null, { status: 403 });
  const db = getDb();
  const visit = await systemAdminVisit(request.headers, db);
  if (visit.status !== "ready") return new Response(null, { status: 404 });
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return new Response(null, { status: 400 });
  return Response.json(
    await readService(body.data.service, { db, force: body.data.refresh }),
    { headers: { "cache-control": "no-store" } },
  );
}
