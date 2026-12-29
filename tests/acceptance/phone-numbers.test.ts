// What the server does with a member's phone, however it was typed: every way
// of saving it stores the standard form +1 (619) 555-0134, a number that can't
// be one is refused, and a number saved earlier another way is handed out in
// the standard form. The screens are in phone-numbers.spec.ts; the spreadsheet
// update and the APOonline import are in member-update.test.ts and
// apoonline-import.test.ts. Vitest + PGlite.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveMemberRows } from "@/server/actions/officer-table.ts";
import { saveProfileAnswers, updateProfile } from "@/server/actions/members.ts";
import { saveContact } from "@/server/actions/onboarding.ts";
import * as s from "@/server/db/schema.ts";
import { signUpContacts } from "@/server/events.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

const STANDARD = "+1 (619) 555-0134";
const REFUSED = `Use 10 digits, like ${STANDARD}. Outside the US, start with + and the country code.`;

let t: Awaited<ReturnType<typeof createTestDb>>;
let savedSwitches: string | undefined;
beforeEach(async () => {
  // The browser run sets APP_SWITCHES=on, which overrides the switch table.
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
});
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  await t.close();
});

async function world() {
  let n = 0;
  const member = async (extra: Partial<typeof s.members.$inferInsert> = {}) =>
    (
      await t.db
        .insert(s.members)
        .values({
          firstName: "Test",
          lastName: `Person${++n}`,
          email: `person${n}@example.test`,
          ...extra,
        })
        .returning()
    )[0]!;
  const admin = await member();
  await t.db.insert(s.admins).values({ memberId: admin.id });
  const [field] = await t.db
    .select()
    .from(s.profileFields)
    .where(eq(s.profileFields.key, "phone"));
  const stored = async (id: string) =>
    (await t.db.select().from(s.members).where(eq(s.members.id, id)))[0]!.phone;
  const me = await member();
  return { member, admin, me, fieldId: field!.id, stored };
}

type World = Awaited<ReturnType<typeof world>>;

const profile = (w: World, phone: string) =>
  updateProfile(t.db, { memberId: w.me.id }, { memberId: w.me.id, phone });

/** Each way the app saves a phone, and where its refusal is reported. */
const SAVES = {
  "Edit profile": async (w: World, phone: string) => {
    const r = await saveProfileAnswers(
      t.db,
      { memberId: w.me.id },
      { memberId: w.me.id, answers: { [w.fieldId]: phone } },
    );
    return {
      ok: r.ok,
      said:
        !r.ok && r.error === "invalid-input" ? r.fieldErrors[w.fieldId] : null,
    };
  },
  "a profile update": async (w: World, phone: string) => {
    const r = await profile(w, phone);
    return {
      ok: r.ok,
      said: !r.ok && r.error === "invalid-input" ? r.fieldErrors.phone : null,
    };
  },
  "the officer table": async (w: World, phone: string) => {
    const r = await saveMemberRows(t.db, { memberId: w.admin.id }, [
      { memberId: w.me.id, answers: { [w.fieldId]: phone } },
    ]);
    const failed = r!.failed[0];
    return {
      ok: r!.saved.length === 1,
      said: failed?.field === w.fieldId ? [failed.message] : null,
    };
  },
  onboarding: async (w: World, phone: string) => {
    await t.db
      .update(s.members)
      .set({ onboardingStep: 2 })
      .where(eq(s.members.id, w.me.id));
    const r = await saveContact(t.db, { memberId: w.me.id }, { phone });
    return {
      ok: r.ok,
      said: !r.ok && r.error === "invalid-input" ? r.fieldErrors.phone : null,
    };
  },
};

describe("Saving a phone", () => {
  it.each(Object.keys(SAVES) as (keyof typeof SAVES)[])(
    "Confirm %s stores a US number in the standard form, keeps another country's as typed, and refuses one with too few or too many digits",
    async (way) => {
      const w = await world();
      const save = SAVES[way];

      for (const typed of ["619.555.0134", "1 619 555 0134", "+16195550134"]) {
        expect((await save(w, typed)).ok, typed).toBe(true);
        expect(await w.stored(w.me.id), typed).toBe(STANDARD);
      }
      for (const abroad of ["+44 20 7946 0958", "+354 123 4567"]) {
        expect((await save(w, abroad)).ok, abroad).toBe(true);
        expect(await w.stored(w.me.id), abroad).toBe(abroad);
      }

      const before = await w.stored(w.me.id);
      for (const wrong of ["555-0134", "619 555 01345"]) {
        expect(await save(w, wrong), wrong).toEqual({
          ok: false,
          said: [REFUSED],
        });
      }
      expect(await w.stored(w.me.id)).toBe(before);
    },
  );

  it("Confirm every accepted way of writing a US number is stored the same, and nothing else gets through", async () => {
    const w = await world();
    for (const typed of [
      "6195550134",
      "619-555-0134",
      "(619) 555-0134",
      "  (619)555-0134 ",
      "16195550134",
      "+1 619 555 0134",
      "+1 (619) 555-0134",
    ]) {
      expect((await profile(w, typed)).ok, typed).toBe(true);
      expect(await w.stored(w.me.id), typed).toBe(STANDARD);
    }
    for (const wrong of [
      "619555013", // nine digits
      "26195550134", // eleven, not starting with 1
      "020 794 6095", // another country's, without + and its code: no US area code starts with 0
      "+1 619 555 013",
      "+1 619 555 01345",
      "+44 123", // fewer than seven digits abroad
      "+44 20 7946 0958 0958 0958 0958", // 31 characters, over the limit of 30
      "+",
      "call me",
    ]) {
      const r = await profile(w, wrong);
      expect(r.ok, wrong).toBe(false);
      expect(r, wrong).toHaveProperty("fieldErrors.phone");
      expect(await w.stored(w.me.id), wrong).toBe(STANDARD);
    }
  });
});

describe("Reading a phone saved another way", () => {
  it("Confirm copying a sign-up list's phone numbers gives the standard form", async () => {
    const w = await world();
    const old = await w.member({ phone: "619.555.0134" });
    const { phones } = await signUpContacts(
      t.db,
      await loadAccess(t.db, w.admin.id),
      [old.id],
    );
    expect(phones).toEqual([STANDARD]);
  });
});
