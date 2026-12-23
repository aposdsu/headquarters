import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import {
  confirmEmailChange,
  requestEmailChange,
  resendEmailChange,
} from "@/server/actions/email-change.ts";
import { changeMemberEmail } from "@/server/actions/members.ts";
import { admins, members, outbox, rateLimits } from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";

// A sign-in email changed while its link is sent again or opened, on a real
// Postgres: they take turns, and neither fails for the other.

const PASSWORD = "a-long-made-up-password";
const SAVED = ["APP_SWITCHES", "BETTER_AUTH_SECRET"] as const;

describeOnPostgres("Overlapping changes of a sign-in email", () => {
  let t: Awaited<ReturnType<typeof createPostgresDb>>;
  const saved: Record<string, string | undefined> = {};
  beforeEach(async () => {
    for (const key of SAVED) saved[key] = process.env[key];
    process.env.APP_SWITCHES = "on";
    process.env.BETTER_AUTH_SECRET = "integration-test-secret-0123456789abcdef";
    clearSwitchCache();
    t = await createPostgresDb();
  });
  afterEach(async () => {
    clearSwitchCache();
    for (const key of SAVED) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    await t.close();
  });

  async function person(name: string) {
    const email = `${name}@example.test`;
    const { id: accountId } = await createAccount(t.db, {
      email,
      password: PASSWORD,
      name,
    });
    const [row] = await t.db
      .insert(members)
      .values({ firstName: name, lastName: "Lee", email, accountId })
      .returning();
    return { memberId: row!.id };
  }

  it("lets both finish, whoever asks and in whichever order", async () => {
    const officer = await person("officer");
    await t.db.insert(admins).values(officer);
    const pat = await person("pat");
    const change = (i: number) =>
      changeMemberEmail(t.db, officer, {
        ...pat,
        email: `pat.${i}@example.test`,
      });
    const own = (i: number) =>
      requestEmailChange(t.db, pat, {
        email: `pat.own.${i}@example.test`,
        password: PASSWORD,
      });
    expect(await change(0)).toMatchObject({ ok: true });
    for (let i = 1; i <= 15; i++) {
      // Only the order they take turns in is asked about here.
      await t.db.delete(rateLimits);
      const [changed, again, byPat, patAgain] = await Promise.all([
        change(i),
        resendEmailChange(t.db, officer, pat),
        own(i),
        resendEmailChange(t.db, pat, pat),
      ]);
      for (const result of [changed, again, byPat, patAgain])
        expect(result).toMatchObject({ ok: true });
    }
    const [row] = await t.db
      .select()
      .from(members)
      .where(eq(members.id, pat.memberId));
    expect(row!.email).toBe("pat@example.test");
  }, 60_000);

  it("an officer changes the address while the member opens the link they were sent, and both finish", async () => {
    const officer = await person("officer");
    await t.db.insert(admins).values(officer);
    for (let i = 1; i <= 15; i++) {
      const sam = await person(`sam${i}`);
      const change = (email: string) =>
        changeMemberEmail(t.db, officer, { ...sam, email });
      // Only this round's link is left to read.
      await t.db.delete(outbox);
      await t.db.delete(rateLimits);
      expect(await change(`sam${i}.first@example.test`)).toMatchObject({
        ok: true,
      });
      const links = (await t.db.select().from(outbox))
        .map((row) => (row.payload as { url?: string }).url)
        .filter((url) => url !== undefined);
      expect(links).toHaveLength(1);
      const token = links[0]!.slice(links[0]!.lastIndexOf("/") + 1);

      const [changed, opened] = await Promise.all([
        change(`sam${i}.second@example.test`),
        confirmEmailChange(t.db, token),
      ]);

      expect(changed).toMatchObject({ ok: true });
      // Whichever went first: the link worked, or it had already stopped.
      if (!opened.ok) expect(opened).toEqual({ ok: false, error: "expired" });
      const [row] = await t.db
        .select()
        .from(members)
        .where(eq(members.id, sam.memberId));
      expect(row!.email).toBe(
        opened.ok ? `sam${i}.first@example.test` : `sam${i}@example.test`,
      );
    }
  }, 60_000);
});
