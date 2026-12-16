// Helpers for the sign-in email change specs: a member with a password, an
// officer who may change it for them, the Google sign-in connection, and the
// link HQ queued in the outbox for an address. Each test makes its own people.
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { expect } from "../support/test";
import { createAccount } from "../../server/accounts.ts";
import { getDb } from "../../server/db/index.ts";
import { members, outbox, signInMethods } from "../../server/db/schema.ts";
import { grantOnly } from "./invitations-helpers";
import { grantRoster, makeMember } from "./roster-helpers";

export const PASSWORD = "a-long-made-up-password-for-tests";
export const FORCE = "force-a-password-reset";

/** A member who signs in with an email and a password. */
export async function makeWithPassword(lastName: string) {
  const email = `chg-${randomUUID().slice(0, 8)}@example.test`;
  const { id: accountId } = await createAccount(getDb(), {
    email,
    password: PASSWORD,
    name: `Pat ${lastName}`,
  });
  const [m] = await getDb()
    .insert(members)
    .values({ firstName: "Pat", lastName, email, accountId })
    .returning({ id: members.id });
  return { id: m!.id, accountId, email, lastName };
}

/** An officer who may change sign-in emails (and sees the roster). */
export async function makeChanger(t: string) {
  const officer = await makeMember({ lastName: `Changer${t}`, signIn: true });
  await grantOnly(officer.id, FORCE);
  await grantRoster(officer.id);
  return officer;
}

export const newAddress = () => `new-${randomUUID().slice(0, 8)}@example.test`;

export async function connectGoogle(accountId: string) {
  await getDb()
    .insert(signInMethods)
    .values({
      id: randomUUID(),
      accountId: `google-${accountId}`,
      providerId: "google",
      userId: accountId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
}

/** The newest confirm link queued for this address, as a path. */
export async function confirmPathFor(address: string): Promise<string> {
  let path = "";
  await expect
    .poll(
      async () => {
        const rows = await getDb()
          .select({ payload: sql<string>`${outbox.payload}::text` })
          .from(outbox)
          .where(sql`${outbox.payload}::text ilike ${"%" + address + "%"}`)
          .orderBy(sql`${outbox.createdAt} desc`);
        for (const r of rows) {
          const m = /\/confirm-email\/[^"\s\\?#<>]+/.exec(
            r.payload.replace(/\\\//g, "/"),
          );
          if (m) {
            path = m[0];
            return true;
          }
        }
        return false;
      },
      { message: `a confirm link queued for ${address}` },
    )
    .toBe(true);
  return path;
}
