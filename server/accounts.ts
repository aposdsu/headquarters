import { hashPassword } from "better-auth/crypto";
import { isEmailAddress } from "../lib/email-address.ts";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./auth.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { accounts, signInMethods } from "./db/schema.ts";

/**
 * Creates an account that signs in with an email and password. Public sign-up
 * is off, so this is the only way accounts are made: invitations and the
 * recovery command call it. The account and its password are saved together.
 */
export async function createAccount(
  db: Database,
  input: { email: string; password: string; name: string },
): Promise<{ id: string }> {
  // The same limits Better Auth applies when signing in, so every account
  // made here can sign in.
  if (
    input.password.length < MIN_PASSWORD_LENGTH ||
    input.password.length > MAX_PASSWORD_LENGTH
  ) {
    throw new Error(
      `A password must be ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters.`,
    );
  }
  if (!isEmailAddress(input.email)) {
    throw new Error("That isn't an email address.");
  }
  const id = crypto.randomUUID();
  const at = now();
  const password = await hashPassword(input.password);
  await db.transaction(async (tx) => {
    await tx.insert(accounts).values({
      id,
      name: input.name,
      email: input.email.toLowerCase(),
      createdAt: at,
      updatedAt: at,
    });
    await tx.insert(signInMethods).values({
      id: crypto.randomUUID(),
      accountId: id,
      providerId: "credential",
      userId: id,
      password,
      createdAt: at,
      updatedAt: at,
    });
  });
  return { id };
}
