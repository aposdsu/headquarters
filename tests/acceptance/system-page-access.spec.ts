import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { accounts } from "../../server/db/schema.ts";
import { recoverSystemAdmin } from "../../server/recovery.ts";
import { signIn } from "../support/auth";
import { expect } from "../support/test";
import { signInMember, test } from "./system-page-helpers";

const SYSTEM_ADMIN_LOCK = 40_000_038;

// A chapter member with no grant who fetches a /system page's server component
// directly (what a client-side navigation does, with the RSC header) is told
// the page isn't found, and gets none of its data. The layout isn't re-run on
// that request, so each page has to check for itself.
const PATHS = [
  "/system",
  "/system/admins",
  "/system/feature-switches",
  "/system/feature-switches/not-a-real-switch",
  "/system/settings",
  "/system/settings/alerts",
  "/system/settings/alerts/database-hours",
  "/system/settings/two-step",
  "/system/settings/uploads",
];

test("Confirm a member without a grant gets not found from every system page's server component", async ({
  page,
}) => {
  await signInMember(page.context(), { admin: true });
  for (const path of PATHS) {
    for (const headers of [{ RSC: "1" }, {}] as Record<string, string>[]) {
      const res = await page.request.get(path, {
        headers,
        maxRedirects: 0,
      });
      expect(res.status(), `${path} ${JSON.stringify(headers)}`).toBe(404);
      const body = await res.text();
      expect(body, path).not.toMatch(/Compute hours|Data transfer|Backups/);
    }
  }
});

// The proxy lets the system admin's own session through whatever its two-step
// state, so a request from one who hasn't finished setting up reaches the
// render. Fetched as a server component alone, without the layout, the page's
// own check is all that stands between it and the data.
test("Confirm a system admin who hasn't finished two-step setup gets not found from every system page's server component", async ({
  page,
}) => {
  const db = getDb();
  const lock = await db.$client.connect();
  let before: boolean | undefined;
  try {
    await lock.query("select pg_advisory_lock($1)", [SYSTEM_ADMIN_LOCK]);
    const [existing] = await db
      .select({
        email: accounts.email,
        twoFactorEnabled: accounts.twoFactorEnabled,
      })
      .from(accounts)
      .where(eq(accounts.isSystemAdmin, true));
    const email =
      existing?.email ??
      (
        await recoverSystemAdmin(db, {
          email: `system-${randomUUID().slice(0, 8)}@example.test`,
        })
      ).email;
    before = existing?.twoFactorEnabled ?? false;
    await db
      .update(accounts)
      .set({ twoFactorEnabled: false })
      .where(eq(accounts.email, email));
    await signIn(page.context(), email);
    for (const path of PATHS) {
      const res = await page.request.get(path, {
        headers: { RSC: "1" },
        maxRedirects: 0,
      });
      expect(res.status(), path).toBe(404);
      expect(await res.text(), path).not.toMatch(
        /Compute hours|Data transfer|Backups/,
      );
    }
  } finally {
    if (before !== undefined)
      await db
        .update(accounts)
        .set({ twoFactorEnabled: before })
        .where(eq(accounts.isSystemAdmin, true));
    await lock.query("select pg_advisory_unlock($1)", [SYSTEM_ADMIN_LOCK]);
    lock.release();
  }
});
