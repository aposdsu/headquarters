// Helpers for the specs that need HQ able to send email. Not a test file.
//
// Without a connected sending account HQ says it can't send. The specs about
// HQ's Google accounts disconnect them while they run, some beside other specs,
// so a test that needs email holds their lock as a reader: such tests run beside
// each other, never while the accounts are being taken away.
//
// Fake Google takes no email, so a link or code asked for stays in the outbox
// for a test to read.
import { getDb } from "../../server/db/index.ts";
import { test as base } from "../support/test";
import {
  ADDRESS,
  GOOGLE_LOCK,
  saveConnection,
} from "./google-connection-helpers";

/** The tag on a test that needs email to work. */
export const NEEDS_EMAIL = "@needs-email";

/**
 * Connects the sending account as the chapter's address, setting one if there's
 * none. It shows no warning to anyone. A spec that runs alone calls this
 * itself; any other uses `test` below.
 */
export async function connectSending() {
  const { $client } = getDb();
  await $client.query(
    `insert into chapter_settings (name, value) values ('sendingEmail', $1)
     on conflict (name) do nothing`,
    [ADDRESS.sending],
  );
  const { rows } = await $client.query<{ value: string }>(
    "select value from chapter_settings where name = 'sendingEmail'",
  );
  await saveConnection("sending", rows[0]!.value);
}

/**
 * HQ can send email while a test tagged `NEEDS_EMAIL` runs, or every test of a
 * file that says `test.use({ everyTestNeedsEmail: true })`.
 */
export const test = base.extend<{
  everyTestNeedsEmail: boolean;
  sendingAccount: void;
}>({
  everyTestNeedsEmail: [false, { option: true }],
  sendingAccount: [
    async ({ everyTestNeedsEmail }, use, testInfo) => {
      const needed = everyTestNeedsEmail || testInfo.tags.includes(NEEDS_EMAIL);
      if (!needed || !process.env.DATABASE_URL) return use();
      const lock = await getDb().$client.connect();
      try {
        await lock.query("select pg_advisory_lock_shared($1)", [GOOGLE_LOCK]);
        await connectSending();
        await use();
      } finally {
        await lock.query("select pg_advisory_unlock_shared($1)", [GOOGLE_LOCK]);
        lock.release();
      }
    },
    // Waiting for the Google connection tests counts as set-up time.
    { auto: true, timeout: 600_000 },
  ],
});
