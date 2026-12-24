import { sql } from "drizzle-orm";
import { getDb } from "@/server/db/index.ts";
import { siteOf } from "@/server/site.ts";

// Which version this is, for the workflow that puts a version on the live site
// only after the dev site ran it. Every page already names its commit, so
// this tells a visitor nothing new. Only the dev site says more: its build's own
// address, and with ?database=1 which changes its database has had. Asking
// without that never wakes the database, so waiting for a build costs none of
// its free hours.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const site = siteOf();
  const version = { site, commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null };
  const headers = { "Cache-Control": "no-store" };
  if (site !== "dev") return Response.json(version, { headers });

  const dev = { ...version, url: `https://${process.env.VERCEL_URL}` };
  if (!searchParams.has("database")) return Response.json(dev, { headers });
  const { rows } = await getDb().execute<{ database: string; applied: string }>(
    sql`select current_database() as database, created_at as applied from drizzle.__drizzle_migrations`,
  );
  return Response.json(
    {
      ...dev,
      database: rows[0]?.database ?? null,
      migrations: rows.map(({ applied }) => Number(applied)),
    },
    { headers },
  );
}
