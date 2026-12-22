import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";

const Body = z.object({ kind: z.enum(["route", "background"]) });

/**
 * Fails on purpose for the system admin, to check that error tracking on the
 * live site receives it: in this handler, or in work nothing awaits. Anyone
 * else gets not found.
 */
export async function POST(request: Request) {
  const visit = await systemAdminVisit(request.headers, getDb(), getAuth());
  if (visit.status !== "ready") return new Response(null, { status: 404 });
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return new Response(null, { status: 400 });
  if (body.data.kind === "route") {
    throw new Error("Error check: route handler");
  }
  void failInBackground();
  // Answer after it has failed: the host can pause the server once it answers.
  await wait(100);
  return new Response(null, { status: 202 });
}

async function failInBackground() {
  await wait(0);
  throw new Error("Error check: background failure");
}
