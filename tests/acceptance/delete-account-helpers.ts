// Helpers for the specs about what deleting an account removes. Not a test file.
import { getDb } from "../../server/db/index.ts";
import { expect } from "../support/test";
import { grantOnly } from "./invitations-helpers";
import { makeMember, tag } from "./roster-helpers";

/** Runs an action in the test's own process with every feature switch on. */
export async function withSwitches<T>(run: () => Promise<T>): Promise<T> {
  const before = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
  try {
    return await run();
  } finally {
    if (before === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = before;
  }
}

/**
 * Deletes a member's account through the action, as an officer who may.
 * Returns that officer's member id.
 */
export async function deleteAccountByOfficer(memberId: string) {
  const officer = await makeMember({ lastName: `Eraser${tag()}` });
  await grantOnly(officer.id, "delete-an-account");
  const { deleteAccount } = await import("../../server/actions/members.ts");
  const r = await withSwitches(() =>
    deleteAccount(getDb(), { memberId: officer.id }, { memberId }),
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return officer.id;
}
