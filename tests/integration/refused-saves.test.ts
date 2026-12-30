import { afterEach, beforeEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { saveProfileAnswers } from "@/server/actions/members.ts";
import {
  admins,
  members,
  profileAnswers,
  profileFields,
} from "@/server/db/schema.ts";
import { createTestDb } from "../support/db.ts";

// A save that points at something deleted since the form was opened says
// what's gone, and saves nothing of the rest.

let t: Awaited<ReturnType<typeof createTestDb>>;
let me: { memberId: string };
const switches = process.env.APP_SWITCHES;
beforeEach(async () => {
  process.env.APP_SWITCHES = "on";
  t = await createTestDb();
  const [admin] = await t.db
    .insert(members)
    .values({ firstName: "Ada", lastName: "Boss" })
    .returning();
  await t.db.insert(admins).values({ memberId: admin!.id });
  me = { memberId: admin!.id };
});
afterEach(async () => {
  if (switches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = switches;
  await t.close();
});

it("says which profile field is gone, and saves none of the answers", async () => {
  const field = {
    kind: "short-text",
    options: [] as string[],
    visibility: "everyone",
    whoDecides: "chapter",
    whoEdits: "member-and-officers",
    askDuringOnboarding: false,
  };
  const [major, gone] = await t.db
    .insert(profileFields)
    .values([
      { ...field, name: "Major", sortOrder: 100 },
      { ...field, name: "Minor", sortOrder: 101 },
    ])
    .returning();
  await t.db.delete(profileFields).where(eq(profileFields.id, gone!.id));
  expect(
    await saveProfileAnswers(t.db, me, {
      memberId: me.memberId,
      answers: { [major!.id]: "Biology", [gone!.id]: "Art" },
    }),
  ).toEqual({
    ok: false,
    error: "invalid-input",
    fieldErrors: { [gone!.id]: ["This field was removed."] },
  });
  expect(await t.db.select().from(profileAnswers)).toEqual([]);
});
