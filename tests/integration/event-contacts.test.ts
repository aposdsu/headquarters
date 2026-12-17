import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { members, profileFields } from "@/server/db/schema.ts";
import { seed, seedMembers } from "@/server/db/seed.ts";
import { signUpContacts } from "@/server/events.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { profileViewer } from "@/server/profile-fields.ts";
import { createTestDb } from "../support/db.ts";

// Copying everyone signed up gives only the emails and phone numbers the
// viewer may see on Members: a chair who doesn't manage the roster doesn't
// get a phone its member keeps private.
let t: Awaited<ReturnType<typeof createTestDb>>;
const [, jordan, , , , , taylor] = seedMembers;

beforeAll(async () => {
  t = await createTestDb();
  await seed(t.db);
  pinClock(new Date("2026-12-10T20:00:00Z"));
  await t.db
    .update(members)
    .set({ phone: "555-0102" })
    .where(eq(members.id, jordan!.id));
});
afterAll(async () => {
  unpinClock();
  await t.close();
});

const contacts = async (viewer: { id: string }) =>
  signUpContacts(t.db, await loadAccess(t.db, viewer.id), [jordan!.id]);

describe("copying a sign-up list's contacts", () => {
  it("leaves out a phone number the viewer may not see", async () => {
    const access = await loadAccess(t.db, taylor!.id);
    expect((await profileViewer(t.db, access)).managesRoster).toBe(false);
    await t.db
      .update(profileFields)
      .set({ visibility: "private" })
      .where(eq(profileFields.key, "phone"));

    expect((await contacts(taylor!)).phones).toEqual([]);
    // Its own member still sees it.
    expect((await contacts(jordan!)).phones).toEqual(["555-0102"]);
  });

  it("gives the phone number once the phone field shows to everyone", async () => {
    await t.db
      .update(profileFields)
      .set({ visibility: "everyone" })
      .where(eq(profileFields.key, "phone"));
    expect((await contacts(taylor!)).phones).toEqual(["555-0102"]);
  });
});
