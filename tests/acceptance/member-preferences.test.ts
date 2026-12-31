// Acceptance tests for member preferences: a member's small display choices
// kept in one place and saved through one action. There is no screen, so
// these are Vitest integration tests (PGlite).
// Project modules are loaded with load() so a missing module fails only the
// test that needs it, with a plain "cannot find" message.
//
// Public surface the tests expect:
//   server/preferences.ts
//     preferences                    the registry: a plain object keyed by
//                                    preference name, each entry
//                                    { schema: <zod schema>, default: <value> }
//                                    (written as "name": preference(schema, default)).
//                                    It starts with one entry, "shared-files-view":
//                                    z.enum(["list", "icons"]), default "list".
//     getPreference(db, actor, name) the signed-in member's saved value, or the
//                                    registry's default when they have no row or
//                                    the stored value no longer fits the schema.
//                                    actor is { memberId }; there is no way to
//                                    ask for another member's value.
//   server/actions/preferences.ts
//     savePreference(db, actor, { name, value })
//                                    action "preferences.save", permission
//                                    "any-member", not behind a feature switch.
//                                    Upserts the actor's own row and writes one
//                                    audit entry (recordType "member-preference",
//                                    recordId the actor's id, recordName the
//                                    preference name, a summary with no value in it).
//                                    An unknown name (own keys of the registry only)
//                                    or a value its schema rejects is invalid-input,
//                                    under "name" or "value", and saves nothing.
//
// "Today" is pinned to 2027-02-10 (20:00 UTC).
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  client: {
    query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
  };
  close: () => Promise<void>;
};

const open: Opened[] = [];
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");
const LATER = new Date("2027-02-11T09:30:00Z");
const NAME = "shared-files-view";

type Row = {
  memberId: string;
  name: string;
  value: unknown;
  updatedAt: Date;
};

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;

  let n = 0;
  const member = async () => {
    n += 1;
    return (
      await db
        .insert(s.members)
        .values({
          firstName: "Test",
          lastName: `Person${n}`,
          email: `person${n}@example.test`,
        })
        .returning()
    )[0] as { id: string };
  };
  const as = (m: { id: string }) => ({ memberId: m.id });

  const rows = async (memberId?: string) =>
    (
      await db
        .select()
        .from(s.memberPreferences)
        .where(
          memberId ? eq(s.memberPreferences.memberId, memberId) : undefined,
        )
    ).sort((a: Row, b: Row) =>
      (a.memberId + a.name).localeCompare(b.memberId + b.name),
    ) as Row[];
  const auditRows = async () =>
    (await db.select().from(s.auditLog)) as { [key: string]: unknown }[];

  const save = async (actor: { memberId: string } | null, input: unknown) => {
    const { savePreference } = await load(
      "@root/server/actions/preferences.ts",
    );
    return savePreference(db, actor, input);
  };
  const read = async (m: { id: string }, name: string = NAME) => {
    const { getPreference } = await load("@root/server/preferences.ts");
    return getPreference(db, as(m), name);
  };

  return { ...t, s, clock, member, as, rows, auditRows, save, read };
}

describe("The registry of preferences", () => {
  it("Confirm every registered preference has a zod schema and a default its own schema accepts, so adding one is one entry", async () => {
    const { preferences } = await load("@root/server/preferences.ts");

    const entries = Object.entries(preferences) as [
      string,
      { schema?: { safeParse?: unknown }; default?: unknown },
    ][];
    expect(entries.length).toBeGreaterThan(0);
    for (const [name, entry] of entries) {
      expect(typeof entry.schema?.safeParse, `${name} has a schema`).toBe(
        "function",
      );
      expect(entry, `${name} has a default`).toHaveProperty("default");
      const parsed = (
        entry.schema as {
          safeParse: (v: unknown) => { success: boolean };
        }
      ).safeParse(entry.default);
      expect(parsed.success, `${name}'s default fits its schema`).toBe(true);
    }
  });

  it("Confirm the shared files view is a choice of list or icons and starts as list", async () => {
    const { preferences } = await load("@root/server/preferences.ts");
    const entry = preferences[NAME];

    expect(entry.default).toBe("list");
    expect(entry.schema.safeParse("list").success).toBe(true);
    expect(entry.schema.safeParse("icons").success).toBe(true);
    for (const wrong of ["grid", "LIST", "", 1, null, undefined, ["list"]]) {
      expect(entry.schema.safeParse(wrong).success, String(wrong)).toBe(false);
    }
  });
});

describe("Saving a preference", () => {
  it("Confirm a signed-in member with no permissions saves a known preference and gets one row and one audit entry", async () => {
    const w = await world();
    const plain = await w.member();

    const result = await w.save(w.as(plain), { name: NAME, value: "icons" });
    expect(result.ok).toBe(true);

    expect(await w.rows()).toEqual([
      {
        memberId: plain.id,
        name: NAME,
        value: "icons",
        updatedAt: PINNED,
      },
    ]);
    const audit = await w.auditRows();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "preferences.save" });
  });

  it("Confirm saving again updates the same row, moves its updated time and adds exactly one more audit entry", async () => {
    const w = await world();
    const me = await w.member();

    await w.save(w.as(me), { name: NAME, value: "icons" });
    w.clock.pinClock(LATER);
    const second = await w.save(w.as(me), { name: NAME, value: "list" });
    expect(second.ok).toBe(true);

    // One row for this member and name, holding the newer value and time.
    expect(await w.rows()).toEqual([
      { memberId: me.id, name: NAME, value: "list", updatedAt: LATER },
    ]);
    const audit = (await w.auditRows()).sort(
      (a, b) => (a.at as Date).getTime() - (b.at as Date).getTime(),
    );
    expect(audit).toHaveLength(2);
    expect(audit.map((r) => (r.at as Date).getTime())).toEqual([
      PINNED.getTime(),
      LATER.getTime(),
    ]);
    expect(audit.map((r) => r.action)).toEqual([
      "preferences.save",
      "preferences.save",
    ]);
  });

  it("Confirm the audit entry says who changed which preference in words and never holds the value", async () => {
    const w = await world();
    const me = await w.member();

    await w.save(w.as(me), { name: NAME, value: "icons" });
    w.clock.pinClock(LATER);
    await w.save(w.as(me), { name: NAME, value: "list" });

    const audit = await w.auditRows();
    expect(audit).toHaveLength(2);
    for (const entry of audit) {
      expect(entry).toMatchObject({
        actorMemberId: me.id,
        action: "preferences.save",
        recordType: "member-preference",
        recordId: me.id,
        recordName: NAME,
      });
      expect(typeof entry.summary).toBe("string");
      expect((entry.summary as string).trim().length).toBeGreaterThan(0);
      // The words of the entry never carry what was chosen.
      expect(JSON.stringify(entry)).not.toMatch(/\b(icons|list)\b/i);
    }
  });
});

describe("Input that is refused", () => {
  it("Confirm an unknown preference name is refused under name and nothing is saved, including names every object already has", async () => {
    const w = await world();
    const me = await w.member();

    const unknown: unknown[] = [
      "no-such-preference",
      "",
      "Shared-Files-View",
      "constructor",
      "__proto__",
      "toString",
      "hasOwnProperty",
      "valueOf",
      5,
      null,
      {},
    ];
    for (const name of unknown) {
      const result = await w.save(w.as(me), { name, value: "list" });
      const label = `name ${JSON.stringify(name)}`;
      expect(result, label).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
      expect(result.fieldErrors.name?.length, label).toBeGreaterThan(0);
      // Only a name that is text reaches the app's own refusal.
      if (typeof name === "string") {
        expect(result.fieldErrors.name, label).toContain(
          "That isn't a preference the app keeps.",
        );
      }
    }

    expect(await w.rows()).toEqual([]);
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm a value the preference's schema rejects is refused under value and nothing is saved", async () => {
    const w = await world();
    const me = await w.member();

    const wrong: unknown[] = [
      "grid",
      "LIST",
      " list",
      "icons ",
      "",
      0,
      1,
      true,
      false,
      null,
      {},
      ["list"],
      { value: "list" },
    ];
    for (const value of wrong) {
      const result = await w.save(w.as(me), { name: NAME, value });
      const label = `value ${JSON.stringify(value)}`;
      expect(result, label).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
      expect(result.fieldErrors.value?.length, label).toBeGreaterThan(0);
    }

    expect(await w.rows()).toEqual([]);
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm a missing name, a missing value or input that isn't an object is refused and nothing is saved", async () => {
    const w = await world();
    const me = await w.member();

    const noValue = await w.save(w.as(me), { name: NAME });
    expect(noValue).toMatchObject({ ok: false, error: "invalid-input" });
    expect(noValue.fieldErrors.value?.length).toBeGreaterThan(0);

    const valueUndefined = await w.save(w.as(me), {
      name: NAME,
      value: undefined,
    });
    expect(valueUndefined).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect(valueUndefined.fieldErrors.value?.length).toBeGreaterThan(0);

    const noName = await w.save(w.as(me), { value: "list" });
    expect(noName).toMatchObject({ ok: false, error: "invalid-input" });
    expect(noName.fieldErrors.name?.length).toBeGreaterThan(0);

    const empty = await w.save(w.as(me), {});
    expect(empty).toMatchObject({ ok: false, error: "invalid-input" });
    expect(empty.fieldErrors.name?.length).toBeGreaterThan(0);

    for (const input of [undefined, null, NAME, "icons", 42, []]) {
      const result = await w.save(w.as(me), input);
      expect(result, `input ${JSON.stringify(input)}`).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
    }

    expect(await w.rows()).toEqual([]);
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm a refused save leaves the value already saved and its audit entry exactly as they were", async () => {
    const w = await world();
    const me = await w.member();

    await w.save(w.as(me), { name: NAME, value: "icons" });
    const savedRows = await w.rows();
    const savedAudit = await w.auditRows();

    w.clock.pinClock(LATER);
    const refused = await w.save(w.as(me), { name: NAME, value: "grid" });
    expect(refused).toMatchObject({ ok: false, error: "invalid-input" });

    expect(await w.rows()).toEqual(savedRows);
    expect(await w.auditRows()).toEqual(savedAudit);
    expect(await w.read(me)).toBe("icons");
  });
});

describe("Reading a preference", () => {
  it("Confirm a member with no row for a name gets the registry's default", async () => {
    const w = await world();
    const me = await w.member();
    const { preferences } = await load("@root/server/preferences.ts");

    expect(await w.read(me)).toBe(preferences[NAME].default);
    expect(await w.read(me)).toBe("list");
    expect(await w.rows()).toEqual([]);
  });

  it("Confirm after a save the member reads what they saved, and the newest value after a change", async () => {
    const w = await world();
    const me = await w.member();

    await w.save(w.as(me), { name: NAME, value: "icons" });
    expect(await w.read(me)).toBe("icons");

    await w.save(w.as(me), { name: NAME, value: "list" });
    expect(await w.read(me)).toBe("list");

    await w.save(w.as(me), { name: NAME, value: "icons" });
    expect(await w.read(me)).toBe("icons");
  });

  it("Confirm a stored value the schema no longer accepts reads as the default", async () => {
    const w = await world();
    const me = await w.member();

    for (const stale of ["grid", 42, ["icons"], { view: "icons" }, true]) {
      await w.db
        .insert(w.s.memberPreferences)
        .values({ memberId: me.id, name: NAME, value: stale })
        .onConflictDoUpdate({
          target: [w.s.memberPreferences.memberId, w.s.memberPreferences.name],
          set: { value: stale },
        });
      expect(await w.read(me), `stored ${JSON.stringify(stale)}`).toBe("list");
    }

    // A value that fits still reads as saved, so the default isn't returned for everything.
    await w.db
      .update(w.s.memberPreferences)
      .set({ value: "icons" })
      .where(eq(w.s.memberPreferences.memberId, me.id));
    expect(await w.read(me)).toBe("icons");
  });

  it("Confirm a row kept for a name that is no longer registered doesn't change what a registered name reads", async () => {
    const w = await world();
    const me = await w.member();

    await w.db
      .insert(w.s.memberPreferences)
      .values({ memberId: me.id, name: "retired-preference", value: "icons" });

    expect(await w.read(me)).toBe("list");
  });
});

describe("Own preferences only", () => {
  it("Confirm a member id in the input is ignored: only the signed-in member's row changes", async () => {
    const w = await world();
    const a = await w.member();
    const b = await w.member();

    const result = await w.save(w.as(a), {
      name: NAME,
      value: "icons",
      memberId: b.id,
      member_id: b.id,
    });
    expect(result.ok).toBe(true);

    expect(await w.rows(b.id)).toEqual([]);
    expect(await w.rows(a.id)).toEqual([
      { memberId: a.id, name: NAME, value: "icons", updatedAt: PINNED },
    ]);
    expect(await w.read(b)).toBe("list");

    // The audit entry is about the member who saved, not the one named in the input.
    const audit = await w.auditRows();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorMemberId: a.id, recordId: a.id });
  });

  it("Confirm one member's saves never change or show to another member", async () => {
    const w = await world();
    const a = await w.member();
    const b = await w.member();

    // B has a row of their own; A has no row, so A reading B's would show "icons".
    await w.save(w.as(b), { name: NAME, value: "icons" });
    expect(await w.read(a)).toBe("list");

    // A saves, then changes their mind later. B's row and time don't move.
    await w.save(w.as(a), { name: NAME, value: "icons" });
    w.clock.pinClock(LATER);
    await w.save(w.as(a), { name: NAME, value: "list" });

    expect(await w.read(a)).toBe("list");
    expect(await w.read(b)).toBe("icons");
    expect(await w.rows(b.id)).toEqual([
      { memberId: b.id, name: NAME, value: "icons", updatedAt: PINNED },
    ]);
    expect(await w.rows(a.id)).toEqual([
      { memberId: a.id, name: NAME, value: "list", updatedAt: LATER },
    ]);
  });

  it("Confirm deleting a member removes their preference rows and no one else's", async () => {
    const w = await world();
    const a = await w.member();
    const b = await w.member();

    await w.save(w.as(a), { name: NAME, value: "icons" });
    await w.save(w.as(b), { name: NAME, value: "icons" });
    expect(await w.rows()).toHaveLength(2);

    // A member with audit entries can't be deleted, so clear theirs first.
    await w.db.delete(w.s.auditLog).where(eq(w.s.auditLog.actorMemberId, a.id));
    await w.db.delete(w.s.members).where(eq(w.s.members.id, a.id));

    expect(await w.rows(a.id)).toEqual([]);
    expect(await w.rows(b.id)).toHaveLength(1);
  });
});

describe("Nobody signed in", () => {
  it("Confirm saving with no signed-in member is refused and nothing is saved", async () => {
    const w = await world();

    const result = await w.save(null, { name: NAME, value: "icons" });
    expect(result).toEqual({ ok: false, error: "not-signed-in" });

    // Not signed in is answered first, even for input that is also invalid.
    const invalid = await w.save(null, { name: "no-such-preference" });
    expect(invalid).toEqual({ ok: false, error: "not-signed-in" });

    expect(await w.rows()).toEqual([]);
    expect(await w.auditRows()).toEqual([]);
  });
});
