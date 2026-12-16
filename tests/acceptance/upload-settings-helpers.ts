// The upload settings are one set for the whole e2e database. Specs that read
// the starting values use this `test`, which shares a database lock; a test
// that changes them holds the lock alone (holdUploadSettings). Not a test file.
import pg from "pg";
import { test as base } from "../support/test";

const LOCK = 40_000_120;

async function take(shared: boolean) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query(`select pg_advisory_lock${shared ? "_shared" : ""}($1)`, [
    LOCK,
  ]);
  return () => client.end();
}

export const holdUploadSettings = () => take(false);

export const test = base.extend<{ startingUploadSettings: void }>({
  startingUploadSettings: [
    async ({}, use) => {
      // Without a database nothing can change them.
      const release = process.env.DATABASE_URL ? await take(true) : null;
      await use();
      await release?.();
    },
    { auto: true, timeout: 600_000 },
  ],
});
