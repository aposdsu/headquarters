import { PGlite, type PGliteInterface } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Database } from "@/server/db/index.ts";
import * as schema from "@/server/db/schema.ts";
import { applyMigrations } from "../../scripts/migrations.ts";

const migrationsFolder = path.join(import.meta.dirname, "../../drizzle");

// PGlite is Postgres compiled to WebAssembly. Compiling it for every test
// database ran machines out of memory, so each test worker compiles it once,
// migrates one template database, and hands every test its own clone.
let template: Promise<PGlite> | undefined;

async function makeTemplate(): Promise<PGlite> {
  const dist = path.dirname(
    fileURLToPath(import.meta.resolve("@electric-sql/pglite")),
  );
  const compile = async (file: string) =>
    WebAssembly.compile(await readFile(path.join(dist, file)));
  const [pgliteWasmModule, initdbWasmModule] = await Promise.all([
    compile("pglite.wasm"),
    compile("initdb.wasm"),
  ]);
  const client = await PGlite.create({ pgliteWasmModule, initdbWasmModule });
  await applyMigrations(drizzle({ client, schema }), migrationsFolder);
  return client;
}

/**
 * A fresh Postgres inside the test process (PGlite) with every migration in
 * drizzle/ applied. Each call is its own empty database: no Docker, no keys.
 */
export async function createTestDb() {
  template ??= makeTemplate();
  const client: PGliteInterface = await (await template).clone();
  const queries: string[] = [];
  const db = drizzle({
    client: client as PGlite,
    schema,
    logger: { logQuery: (query) => queries.push(query) },
  });
  return {
    db: db as unknown as Database,
    /** Every query made through `db`, in order. */
    queries,
    client,
    close: () => client.close(),
  };
}
