// Empties a preview's own database, so each build starts from nothing.

import { sql, type SQL } from "drizzle-orm";

type Db = { execute(query: SQL): Promise<{ rows: unknown[] }> };

/** Refuses, and changes nothing, when connected to any database but `name`. */
export async function wipePreviewDatabase(db: Db, name: string) {
  const { rows } = await db.execute(sql`select current_database() as name`);
  const connected = (rows[0] as { name: string }).name;
  if (connected !== name) {
    throw new Error(
      `Only a preview's own database is wiped. This is connected to ${connected}, not ${name}. Nothing was changed.`,
    );
  }
  await db.execute(sql`drop schema if exists drizzle cascade`);
  // A build stopped between these two leaves no public schema for the next.
  await db.execute(sql`drop schema if exists public cascade`);
  await db.execute(sql`create schema public`);
}
