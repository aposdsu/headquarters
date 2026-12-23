import { afterEach, beforeEach, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { setGraduationOrder } from "@/server/actions/graduation.ts";
import { saveProfileAnswers } from "@/server/actions/members.ts";
import {
  accountTypes,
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

it("names the account types to take out of the graduation order, and leaves the order alone", async () => {
  const made = await t.db
    .insert(accountTypes)
    .values(
      ["Keeper", "Honorary", "Pledge"].map((name, i) => ({
        name,
        pluralName: `${name}s`,
        sortOrder: 100 + i,
      })),
    )
    .returning();
  const [kept, honorary, pledge] = made.map((m) => m.id) as [
    string,
    string,
    string,
  ];
  await t.db
    .update(accountTypes)
    .set({ deletedAt: new Date() })
    .where(inArray(accountTypes.id, [honorary, pledge]));
  const why = async (...accountTypeIds: string[]) => {
    const r = await setGraduationOrder(t.db, me, { accountTypeIds });
    return !r.ok && r.error === "invalid-input" ? r.fieldErrors[""] : r;
  };
  expect(await why(honorary, kept)).toEqual([
    "Honorary isn't in HQ anymore. Take it out of the order, then save again.",
  ]);
  expect(await why(pledge, kept, honorary)).toEqual([
    "Pledge and Honorary aren't in HQ anymore. Take them out of the order, then save again.",
  ]);
  expect(await why(kept, crypto.randomUUID())).toEqual([
    "This account type isn't in HQ anymore.",
  ]);
  const [after] = await t.db
    .select()
    .from(accountTypes)
    .where(eq(accountTypes.id, kept));
  expect(after!.graduationPlace).toBeNull();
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
    fieldErrors: { [gone!.id]: ["This field isn't in HQ anymore."] },
  });
  expect(await t.db.select().from(profileAnswers)).toEqual([]);
});
