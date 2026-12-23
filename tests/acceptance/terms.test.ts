// Acceptance tests for Terms, server side. Vitest + PGlite. The
// screens are in terms.spec.ts (Playwright). Making a term current, saving
// dates and deleting are tested here, not in the browser, because every e2e
// spec shares one seeded database whose current term other specs rely on.
//
// The interface these tests build to (server/actions/terms.ts, all behind the
// "chapter-setup" switch; off: "not-found"; called as action(db, {memberId}, input)):
//   createTerm       { name, startsOn, endsOn, isCurrent?, replaces? }  "change-chapter-settings"; data { id, name }
//   updateTerm       { termId, name?, isCurrent?, replaces? }  "change-chapter-settings"
//                    (making a term current switches the old one off, and
//                    takes `replaces`, the id of that old one, so the mark is
//                    never taken from a term the caller didn't know had it;
//                    not needed when no term is current, or this one already is)
//                    (the current term can't be switched off: another is made
//                    current instead)
//   changeTermDates  { termId, startsOn, endsOn, confirmed? } "change-term-dates"
//                    (new dates that leave today outside a term that includes
//                    it end officers' permissions at once, so they're only
//                    saved with confirmed: true)
//   deleteTerm       { termId }                              "change-chapter-settings"
//   termUsage(db, termId) -> { label, count? }[]  only kinds that have records.
//                    Labels such as "members' account types", "positions held",
//                    "grants", "fees" and "budget" (singular for a count of 1);
//                    "dues amounts" has no count.
// Refusals are { ok: false, error: "invalid-input", fieldErrors } with:
//   name taken       fieldErrors.name    "There's already a term called Spring 2027."
//   last < first     fieldErrors.endsOn  "Enter a last day after the first day."
//   overlap          fieldErrors.endsOn  "These dates overlap Fall 2026 (Aug 24 – Dec 18, 2026). Choose dates outside it."
//   used by records  fieldErrors.termId  one message naming each kind with its count
//   current term     fieldErrors.termId  "The current term can't be deleted."
//   current switched off  fieldErrors.isCurrent
//   leaves today     fieldErrors.confirmed
//   replaces wrong   fieldErrors.replaces  (isCurrent: true without the current term's id)
//   changes who can change permissions  fieldErrors[""]  (only for someone who
//                    can't change them; the words are a placeholder)
// Terms are read straight from the terms table; dates are "YYYY-MM-DD".
//
// Manual checks left out: none.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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
  close: () => Promise<void>;
};

// The e2e run sets APP_SWITCHES=on, which overrides the switch table; clear it
// so the switch states these tests set up are the real ones.
let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});

const open: Opened[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const SWITCH = "chapter-setup";
const day = (iso: string) => new Date(`${iso}T20:00:00Z`); // noon in Pacific time

type Term = {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  isCurrent: boolean;
};

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(day("2027-02-10"));

  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const fall = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
  const spring = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });

  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const admin = async () => {
    const m = await member();
    await insert(s.admins, { memberId: m.id });
    return m;
  };
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: spring.id,
      memberId: m.id,
    });
    return m;
  };
  const switchState = (state: string) =>
    insert(s.featureSwitches, { name: SWITCH, state });
  const auditRows = async () =>
    (await db.select().from(s.auditLog)) as { action: string }[];

  const actions = await load("@root/server/actions/terms.ts");
  const perms = await load("@root/server/permissions/check.ts");

  // Newest first, as the list shows them.
  const terms = async () =>
    ((await db.select().from(s.terms)) as Term[]).sort((a, b) =>
      b.startsOn.localeCompare(a.startsOn),
    );
  const byName = async (name: string) =>
    (await terms()).find((x) => x.name === name);

  return {
    ...t,
    s,
    insert,
    fall,
    spring,
    member,
    admin,
    grantedOnly,
    switchState,
    auditRows,
    terms,
    byName,
    perms,
    createTerm: actions.createTerm,
    updateTerm: actions.updateTerm,
    changeTermDates: actions.changeTermDates,
    deleteTerm: actions.deleteTerm,
    termUsage: actions.termUsage,
    asActor: (m: { id: string }) => ({ memberId: m.id }),
  };
}

/** The switch on and an admin who can do everything. */
async function adminWorld() {
  const w = await world();
  await w.switchState("everyone");
  const me = await w.admin();
  return { ...w, me, actor: { memberId: me.id } };
}

const summer = {
  name: "Summer 2027",
  startsOn: "2027-06-01",
  endsOn: "2027-08-14",
  isCurrent: false,
};

// ---------------------------------------------------------------------------

describe("creating terms", () => {
  it("Confirm an admin who creates Spring 2028 with a start and end date sees it listed with its dates, newest first", async () => {
    const w = await adminWorld();
    const r = await w.createTerm(w.db, w.actor, {
      name: "Spring 2028",
      startsOn: "2028-01-18",
      endsOn: "2028-05-12",
      isCurrent: false,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const list = await w.terms();
    expect(list.map((x) => x.name)).toEqual([
      "Spring 2028",
      "Spring 2027",
      "Fall 2026",
    ]);
    expect(list[0]).toMatchObject({
      id: r.data.id,
      startsOn: "2028-01-18",
      endsOn: "2028-05-12",
      isCurrent: false,
    });
    expect(
      (await w.auditRows()).filter((a) => /^terms\./.test(a.action)),
    ).toHaveLength(1);
  });

  it("Confirm creating a term as current makes it the only current term", async () => {
    const w = await adminWorld();
    const r = await w.createTerm(w.db, w.actor, {
      ...summer,
      isCurrent: true,
      replaces: w.spring.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const current = (await w.terms()).filter((x) => x.isCurrent);
    expect(current.map((x) => x.name)).toEqual(["Summer 2027"]);
  });
});

describe("the current term", () => {
  it("Confirm marking Fall 2026 as current makes it the only current term, and Spring 2027 stops being current", async () => {
    const w = await adminWorld();
    const r = await w.updateTerm(w.db, w.actor, {
      termId: w.fall.id,
      isCurrent: true,
      replaces: w.spring.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const terms = await w.terms();
    expect(terms.filter((x) => x.isCurrent).map((x) => x.name)).toEqual([
      "Fall 2026",
    ]);
    expect(
      (await w.auditRows()).filter((a) => /^terms\./.test(a.action)),
    ).toHaveLength(1);
  });
});

describe("taking the current mark from another term", () => {
  it("Confirm creating or marking a term as current is refused without naming the term that's current now, or naming one that no longer is, and nothing is saved", async () => {
    const w = await adminWorld();
    const before = await w.terms();
    // Left out, then a term that isn't the current one.
    for (const replaces of [undefined, w.fall.id]) {
      for (const r of [
        await w.createTerm(w.db, w.actor, {
          ...summer,
          isCurrent: true,
          replaces,
        }),
        await w.updateTerm(w.db, w.actor, {
          termId: w.fall.id,
          isCurrent: true,
          replaces,
        }),
      ]) {
        expect(r.ok).toBe(false);
        expect(r.error).toBe("invalid-input");
        expect(r.fieldErrors.replaces?.length).toBeGreaterThan(0);
      }
    }
    expect(await w.terms()).toEqual(before);
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm no term has to be named when the term is already the current one, or when none is current", async () => {
    const w = await adminWorld();
    const same = await w.updateTerm(w.db, w.actor, {
      termId: w.spring.id,
      isCurrent: true,
    });
    expect(same.ok, JSON.stringify(same)).toBe(true);

    await w.db.update(w.s.terms).set({ isCurrent: false });
    const marked = await w.updateTerm(w.db, w.actor, {
      termId: w.fall.id,
      isCurrent: true,
    });
    expect(marked.ok, JSON.stringify(marked)).toBe(true);

    await w.db.update(w.s.terms).set({ isCurrent: false });
    const made = await w.createTerm(w.db, w.actor, {
      ...summer,
      isCurrent: true,
    });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const current = (await w.terms()).filter((x) => x.isCurrent);
    expect(current.map((x) => x.name)).toEqual(["Summer 2027"]);
  });
});

describe("switching the current mark off", () => {
  it("Confirm the current term can't be switched off, so it stays current, while sending that a term isn't current is still fine when it isn't", async () => {
    const w = await adminWorld();
    const r = await w.updateTerm(w.db, w.actor, {
      termId: w.spring.id,
      isCurrent: false,
    });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors.isCurrent?.length).toBeGreaterThan(0);
    expect((await w.byName("Spring 2027"))!.isCurrent).toBe(true);
    expect(await w.auditRows()).toEqual([]);

    const other = await w.updateTerm(w.db, w.actor, {
      termId: w.fall.id,
      isCurrent: false,
    });
    expect(other.ok, JSON.stringify(other)).toBe(true);
    const current = (await w.terms()).filter((x) => x.isCurrent);
    expect(current.map((x) => x.name)).toEqual(["Spring 2027"]);
  });
});

describe("dates that would leave today outside its term", () => {
  // Today is Feb 10, 2027, inside Spring 2027.
  const leaving = [
    {
      what: "a first day after today",
      startsOn: "2027-02-11",
      endsOn: "2027-05-14",
    },
    {
      what: "a last day already past",
      startsOn: "2027-01-19",
      endsOn: "2027-02-09",
    },
  ];

  it.each(
    leaving.flatMap((d) => [true, false].map((mark) => ({ ...d, mark }))),
  )(
    "Confirm $what is saved only once confirmed (term marked current: $mark), so an officer keeps their permission until then",
    async ({ startsOn, endsOn, mark }) => {
      const w = await adminWorld();
      if (!mark) {
        const marked = await w.updateTerm(w.db, w.actor, {
          termId: w.fall.id,
          isCurrent: true,
          replaces: w.spring.id,
        });
        expect(marked.ok, JSON.stringify(marked)).toBe(true);
      }
      const officer = await w.grantedOnly("view-reports");
      const hasReports = async () =>
        w.perms.can(
          await w.perms.loadAccess(w.db, officer.id),
          "view-reports",
        ) as boolean;
      const before = await w.terms();
      const audits = (await w.auditRows()).length;
      const input = { termId: w.spring.id, startsOn, endsOn };

      const asked = await w.changeTermDates(w.db, w.actor, input);
      expect(asked.ok).toBe(false);
      expect(asked.error).toBe("invalid-input");
      expect(asked.fieldErrors.confirmed?.length).toBeGreaterThan(0);
      expect(await w.terms()).toEqual(before);
      expect((await w.auditRows()).length).toBe(audits);
      expect(await hasReports()).toBe(true);

      const saved = await w.changeTermDates(w.db, w.actor, {
        ...input,
        confirmed: true,
      });
      expect(saved.ok, JSON.stringify(saved)).toBe(true);
      expect(await w.byName("Spring 2027")).toMatchObject({ startsOn, endsOn });
      expect(await hasReports()).toBe(false);
    },
  );

  it("Confirm dates that keep today inside, and new dates for a term today isn't in, save without being confirmed", async () => {
    const w = await adminWorld();
    const inside = await w.changeTermDates(w.db, w.actor, {
      termId: w.spring.id,
      startsOn: "2027-02-10",
      endsOn: "2027-02-10",
    });
    expect(inside.ok, JSON.stringify(inside)).toBe(true);
    const past = await w.changeTermDates(w.db, w.actor, {
      termId: w.fall.id,
      startsOn: "2026-08-25",
      endsOn: "2026-12-11",
    });
    expect(past.ok, JSON.stringify(past)).toBe(true);
  });
});

describe("refusing bad terms", () => {
  it("Confirm a term that ends before it starts is refused with 'Enter a last day after the first day.' and nothing is saved", async () => {
    const w = await adminWorld();
    const before = await w.terms();
    const made = await w.createTerm(w.db, w.actor, {
      ...summer,
      startsOn: "2027-08-14",
      endsOn: "2027-06-01",
    });
    expect(made.ok).toBe(false);
    expect(made.error).toBe("invalid-input");
    expect(made.fieldErrors.endsOn).toEqual([
      "Enter a last day after the first day.",
    ]);
    const changed = await w.changeTermDates(w.db, w.actor, {
      termId: w.spring.id,
      startsOn: "2027-05-14",
      endsOn: "2027-01-19",
    });
    expect(changed.error).toBe("invalid-input");
    expect(changed.fieldErrors.endsOn).toEqual([
      "Enter a last day after the first day.",
    ]);
    expect(await w.terms()).toEqual(before);
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm a term that overlaps another is refused naming that term and its dates, and nothing is saved", async () => {
    const w = await adminWorld();
    const before = await w.terms();

    const inside = await w.createTerm(w.db, w.actor, {
      ...summer,
      startsOn: "2026-10-01",
      endsOn: "2026-11-01",
    });
    expect(inside.error).toBe("invalid-input");
    expect(inside.fieldErrors.endsOn).toEqual([
      "These dates overlap Fall 2026 (Aug 24 – Dec 18, 2026). Choose dates outside it.",
    ]);

    // Running from inside Fall 2026 into Spring 2027 overlaps both: it names one.
    const across = await w.createTerm(w.db, w.actor, {
      ...summer,
      startsOn: "2026-12-01",
      endsOn: "2027-02-01",
    });
    expect(across.fieldErrors.endsOn?.[0]).toMatch(
      /^These dates overlap (Fall 2026 \(Aug 24 – Dec 18, 2026\)|Spring 2027 \(Jan 19 – May 14, 2027\))\. Choose dates outside it\.$/,
    );

    // Changing a term's dates so they reach into its neighbour is refused too,
    // but a term never overlaps itself.
    const stretched = await w.changeTermDates(w.db, w.actor, {
      termId: w.fall.id,
      startsOn: "2026-08-24",
      endsOn: "2027-02-01",
    });
    expect(stretched.error).toBe("invalid-input");
    expect(stretched.fieldErrors.endsOn?.[0]).toBe(
      "These dates overlap Spring 2027 (Jan 19 – May 14, 2027). Choose dates outside it.",
    );
    expect(await w.terms()).toEqual(before);

    const shorter = await w.changeTermDates(w.db, w.actor, {
      termId: w.fall.id,
      startsOn: "2026-08-24",
      endsOn: "2026-12-11",
    });
    expect(shorter.ok, JSON.stringify(shorter)).toBe(true);
    expect((await w.byName("Fall 2026"))!.endsOn).toBe("2026-12-11");
    expect(await w.byName("Summer 2027")).toBeUndefined();
  });

  it("Confirm a name that is already a term's is refused with 'There's already a term called Spring 2027.'", async () => {
    const w = await adminWorld();
    const made = await w.createTerm(w.db, w.actor, {
      ...summer,
      name: "Spring 2027",
    });
    expect(made.error).toBe("invalid-input");
    expect(made.fieldErrors.name).toEqual([
      "There's already a term called Spring 2027.",
    ]);
    const renamed = await w.updateTerm(w.db, w.actor, {
      termId: w.fall.id,
      name: "Spring 2027",
    });
    expect(renamed.error).toBe("invalid-input");
    expect(renamed.fieldErrors.name).toEqual([
      "There's already a term called Spring 2027.",
    ]);
    expect((await w.terms()).length).toBe(2);
  });
});

describe("changing the current term's last day", () => {
  it("Confirm a member with 'Change term dates' who moves the current term's last day ends position permissions on the new date, not the old one", async () => {
    const w = await world();
    await w.switchState("everyone");
    const dates = await w.grantedOnly("change-term-dates");

    // An officer: holds a position this term, and the position's role gives view-reports.
    const group = await w.insert(w.s.groups, { name: "Officers" });
    const position = await w.insert(w.s.positions, {
      groupId: group.id,
      name: "Historian",
    });
    const officer = await w.member();
    await w.insert(w.s.positionHolders, {
      positionId: position.id,
      memberId: officer.id,
      termId: w.spring.id,
    });
    const role = await w.insert(w.s.roles, { name: "Historian role" });
    await w.insert(w.s.rolePermissions, {
      roleId: role.id,
      permission: "view-reports",
    });
    await w.insert(w.s.grants, {
      roleId: role.id,
      termId: w.spring.id,
      positionId: position.id,
    });

    const clock = await load("@root/server/clock.ts");
    const hasReports = async (iso: string) => {
      clock.pinClock(day(iso));
      const access = await w.perms.loadAccess(w.db, officer.id);
      return w.perms.can(access, "view-reports") as boolean;
    };

    // Before: the position's permissions last to the term's last day, May 14.
    expect(await hasReports("2027-05-10")).toBe(true);
    expect(await hasReports("2027-05-14")).toBe(true);
    expect(await hasReports("2027-05-15")).toBe(false);

    clock.pinClock(day("2027-02-10"));
    const r = await w.changeTermDates(w.db, w.asActor(dates), {
      termId: w.spring.id,
      startsOn: "2027-01-19",
      endsOn: "2027-05-08",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.byName("Spring 2027"))!.endsOn).toBe("2027-05-08");

    // After: they last to the new last day, May 8, and stop the day after.
    expect(await hasReports("2027-05-08")).toBe(true);
    expect(await hasReports("2027-05-09")).toBe(false);
    expect(await hasReports("2027-05-10")).toBe(false);
  });

  it("Confirm admins can change dates, and 'Change term dates' covers the dates only: the name and the current mark need 'Change chapter settings', which in turn can't change dates", async () => {
    const w = await world();
    await w.switchState("everyone");
    const admin = await w.admin();
    const dates = await w.grantedOnly("change-term-dates");
    const settings = await w.grantedOnly("change-chapter-settings");
    const before = await w.terms();
    const forbidden = { ok: false, error: "forbidden" };
    const newDates = {
      termId: w.spring.id,
      startsOn: "2027-01-19",
      endsOn: "2027-05-08",
    };

    expect(
      await w.updateTerm(w.db, w.asActor(dates), {
        termId: w.spring.id,
        name: "Spring 2027 (new)",
      }),
    ).toEqual(forbidden);
    expect(
      await w.updateTerm(w.db, w.asActor(dates), {
        termId: w.fall.id,
        isCurrent: true,
      }),
    ).toEqual(forbidden);
    expect(await w.createTerm(w.db, w.asActor(dates), summer)).toEqual(
      forbidden,
    );
    expect(
      await w.deleteTerm(w.db, w.asActor(dates), { termId: w.fall.id }),
    ).toEqual(forbidden);
    expect(
      await w.changeTermDates(w.db, w.asActor(settings), newDates),
    ).toEqual(forbidden);
    expect(await w.terms()).toEqual(before);

    // Each does their own part, and an admin does both.
    const renamed = await w.updateTerm(w.db, w.asActor(settings), {
      termId: w.spring.id,
      name: "Spring 2027 (new)",
    });
    expect(renamed.ok, JSON.stringify(renamed)).toBe(true);
    const moved = await w.changeTermDates(w.db, w.asActor(dates), newDates);
    expect(moved.ok, JSON.stringify(moved)).toBe(true);
    const adminMoved = await w.changeTermDates(w.db, w.asActor(admin), {
      ...newDates,
      endsOn: "2027-05-07",
    });
    expect(adminMoved.ok, JSON.stringify(adminMoved)).toBe(true);
    const now = (await w.byName("Spring 2027 (new)"))!;
    expect(now.endsOn).toBe("2027-05-07");
  });

  it("Confirm a member with no permission, and a signed-out caller, are refused every term action and nothing changes", async () => {
    const w = await world();
    await w.switchState("everyone");
    const nobody = await w.grantedOnly("view-reports");
    const before = await w.terms();
    const calls = [
      (a: unknown) => w.createTerm(w.db, a, summer),
      (a: unknown) =>
        w.updateTerm(w.db, a, { termId: w.fall.id, name: "Autumn 2026" }),
      (a: unknown) =>
        w.changeTermDates(w.db, a, {
          termId: w.spring.id,
          startsOn: "2027-01-19",
          endsOn: "2027-05-08",
        }),
      (a: unknown) => w.deleteTerm(w.db, a, { termId: w.fall.id }),
    ];
    for (const call of calls) {
      expect(await call(w.asActor(nobody))).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await call(null)).toEqual({ ok: false, error: "not-signed-in" });
    }
    expect(await w.terms()).toEqual(before);
    expect(await w.auditRows()).toEqual([]);
  });
});

describe("new dates that change who can change permissions", () => {
  // Today is Feb 10, 2027, inside Spring 2027. Fall 2026 has ended.
  const REFUSED = {
    ok: false,
    error: "invalid-input",
    fieldErrors: {
      "": [
        "Only someone who can change permissions can save these dates, because they change who else can.\nAsk an admin to do it.",
      ],
    },
  };

  /** An officer who changes terms and can't change permissions, an admin, and
   * someone who can change permissions in the given term. */
  async function withSomeoneWhoCan(term: "fall" | "spring" | "next") {
    const w = await adminWorld();
    const officer = await w.grantedOnly(
      "change-term-dates",
      "change-chapter-settings",
    );
    const next = await w.insert(w.s.terms, {
      name: "Fall 2027",
      startsOn: "2027-08-23",
      endsOn: "2027-12-17",
      isCurrent: false,
    });
    const them = await w.member();
    const role = await w.insert(w.s.roles, { name: "Gives permissions" });
    await w.insert(w.s.rolePermissions, {
      roleId: role.id,
      permission: "change-permissions",
    });
    await w.insert(w.s.grants, {
      roleId: role.id,
      termId: { fall: w.fall, spring: w.spring, next }[term].id,
      memberId: them.id,
    });
    const move = (
      by: { id: string },
      termId: string,
      startsOn: string,
      endsOn: string,
    ) =>
      w.changeTermDates(w.db, w.asActor(by), {
        termId,
        startsOn,
        endsOn,
        confirmed: true,
      });
    return { ...w, officer, next, move };
  }

  it.each([
    {
      what: "giving an ended term dates that haven't ended",
      term: "fall" as const,
      startsOn: "2027-06-01",
      endsOn: "2027-08-14",
    },
    {
      what: "ending this term",
      term: "spring" as const,
      startsOn: "2027-01-19",
      endsOn: "2027-02-09",
    },
    {
      what: "giving this term an earlier last day that's still ahead",
      term: "spring" as const,
      startsOn: "2027-01-19",
      endsOn: "2027-04-30",
    },
    {
      what: "moving this term off today",
      term: "spring" as const,
      startsOn: "2027-02-11",
      endsOn: "2027-05-14",
    },
  ])(
    "Confirm $what, when someone in it can change permissions, is refused for an officer and saved for an admin",
    async ({ term, startsOn, endsOn }) => {
      const w = await withSomeoneWhoCan(term);
      const before = await w.terms();
      const audits = (await w.auditRows()).length;

      expect(await w.move(w.officer, w[term].id, startsOn, endsOn)).toEqual(
        REFUSED,
      );
      // Refused before being asked about today.
      expect(
        await w.changeTermDates(w.db, w.asActor(w.officer), {
          termId: w[term].id,
          startsOn,
          endsOn,
        }),
      ).toEqual(REFUSED);
      expect(await w.terms()).toEqual(before);
      expect((await w.auditRows()).length).toBe(audits);

      const saved = await w.move(w.me, w[term].id, startsOn, endsOn);
      expect(saved.ok, JSON.stringify(saved)).toBe(true);
    },
  );

  it("Confirm an officer can still give this term a later last day, move next term's dates, and create, rename and mark a term current", async () => {
    const w = await withSomeoneWhoCan("spring");
    const actor = w.asActor(w.officer);
    for (const result of [
      await w.move(w.officer, w.spring.id, "2027-01-19", "2027-05-21"),
      await w.move(w.officer, w.next.id, "2027-08-30", "2027-12-10"),
      await w.createTerm(w.db, actor, {
        name: "Spring 2028",
        startsOn: "2028-01-18",
        endsOn: "2028-05-12",
        isCurrent: false,
      }),
      await w.updateTerm(w.db, actor, {
        termId: w.next.id,
        name: "Autumn 2027",
      }),
      await w.updateTerm(w.db, actor, {
        termId: w.next.id,
        isCurrent: true,
        replaces: w.spring.id,
      }),
    ]) {
      expect(result.ok, JSON.stringify(result)).toBe(true);
    }
  });

  it("Confirm an officer can still move next term's dates when someone in it can change permissions", async () => {
    const w = await withSomeoneWhoCan("next");
    const moved = await w.move(
      w.officer,
      w.next.id,
      "2027-08-30",
      "2027-12-10",
    );
    expect(moved.ok, JSON.stringify(moved)).toBe(true);
  });

  it("Confirm an officer can give this term an earlier last day when nobody in it can change permissions", async () => {
    const w = await withSomeoneWhoCan("next");
    const moved = await w.move(
      w.officer,
      w.spring.id,
      "2027-01-19",
      "2027-04-30",
    );
    expect(moved.ok, JSON.stringify(moved)).toBe(true);
  });

  it("Confirm an officer can still move an ended term nobody could change permissions through", async () => {
    const w = await withSomeoneWhoCan("spring");
    const moved = await w.move(
      w.officer,
      w.fall.id,
      "2027-06-01",
      "2027-08-14",
    );
    expect(moved.ok, JSON.stringify(moved)).toBe(true);
  });
});

describe("deleting terms", () => {
  it("Confirm deleting a term that records belong to is refused saying what uses it with counts, and the term and its records stay", async () => {
    const w = await adminWorld();
    const type = await w.insert(w.s.accountTypes, { name: "Active" });
    for (let i = 0; i < 2; i++) {
      const m = await w.member();
      await w.insert(w.s.memberAccountTypes, {
        memberId: m.id,
        termId: w.fall.id,
        accountTypeId: type.id,
      });
    }
    const group = await w.insert(w.s.groups, { name: "Officers" });
    const position = await w.insert(w.s.positions, {
      groupId: group.id,
      name: "Historian",
    });
    for (let i = 0; i < 2; i++) {
      const m = await w.member();
      await w.insert(w.s.positionHolders, {
        positionId: position.id,
        memberId: m.id,
        termId: w.fall.id,
      });
    }

    expect(await w.termUsage(w.db, w.fall.id)).toEqual(
      expect.arrayContaining([
        { label: "members' account types", count: 2 },
        { label: "positions held", count: 2 },
      ]),
    );
    expect(await w.termUsage(w.db, w.spring.id)).toEqual([]);

    const r = await w.deleteTerm(w.db, w.actor, { termId: w.fall.id });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("invalid-input");
    const message = JSON.stringify(r.fieldErrors.termId);
    expect(message).toContain("2 members' account types");
    expect(message).toContain("2 positions held");
    expect(await w.byName("Fall 2026")).toBeDefined();
    expect((await w.db.select().from(w.s.memberAccountTypes)).length).toBe(2);
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm a term nothing uses can be deleted, and it leaves the list", async () => {
    const w = await adminWorld();
    const made = await w.createTerm(w.db, w.actor, summer);
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const r = await w.deleteTerm(w.db, w.actor, { termId: made.data.id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.byName("Summer 2027")).toBeUndefined();
    // A term that isn't there any more isn't there to delete.
    expect(
      (await w.deleteTerm(w.db, w.actor, { termId: made.data.id })).error,
    ).toBe("not-found");
  });

  it("Confirm the current term can't be deleted even when nothing uses it", async () => {
    const w = await adminWorld();
    const r = await w.deleteTerm(w.db, w.actor, { termId: w.spring.id });
    expect(r.ok).toBe(false);
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors.termId).toEqual([
      "The current term can't be deleted.",
    ]);
    expect(await w.byName("Spring 2027")).toBeDefined();
  });
});

describe("deleting a term that only money records belong to", () => {
  type World = Awaited<ReturnType<typeof adminWorld>>;

  const budget = async (w: World, termId: string) => {
    const group = await w.insert(w.s.groups, { name: "Officers" });
    await w.insert(w.s.budgets, {
      termId,
      groupId: group.id,
      name: "Socials",
      cents: 5000,
    });
  };

  const fee = (w: World, termId: string) =>
    w.insert(w.s.fees, {
      id: crypto.randomUUID(),
      termId,
      name: "Retreat",
    });

  const records: {
    what: string;
    add: (w: World) => Promise<unknown>;
    usage?: { label: string; count?: number };
  }[] = [
    {
      what: "dues amounts",
      add: (w) =>
        w.insert(w.s.duesTerms, { termId: w.fall.id, dueOn: "2026-10-01" }),
      usage: { label: "dues amounts" },
    },
    {
      what: "one fee",
      add: (w) => fee(w, w.fall.id),
      usage: { label: "fee", count: 1 },
    },
    {
      what: "two fees",
      add: async (w) => {
        await fee(w, w.fall.id);
        await fee(w, w.fall.id);
      },
      usage: { label: "fees", count: 2 },
    },
    {
      what: "a budget",
      add: (w) => budget(w, w.fall.id),
      usage: { label: "budget", count: 1 },
    },
    {
      what: "a member's changed dues",
      add: async (w) =>
        w.insert(w.s.memberDues, {
          memberId: (await w.member()).id,
          termId: w.fall.id,
          cents: 0,
          note: "Waived",
        }),
    },
    {
      what: "a late fee",
      add: async (w) =>
        w.insert(w.s.lateFees, {
          memberId: (await w.member()).id,
          termId: w.fall.id,
          cents: 500,
          dueOn: "2026-10-09",
          unpaidBy: "2026-10-08",
        }),
    },
    {
      what: "a hand-over",
      // Its task is in the other term, so the hand-over is all this one has.
      add: async (w) => {
        const group = await w.insert(w.s.groups, { name: "Officers" });
        const position = await w.insert(w.s.positions, {
          groupId: group.id,
          name: "Historian",
        });
        const task = await w.insert(w.s.tasks, {
          title: "Hand over",
          termId: w.spring.id,
          dueOn: "2027-02-20",
          how: "transition",
        });
        await w.insert(w.s.positionTransitions, {
          positionId: position.id,
          fromTermId: w.fall.id,
          toTermId: w.spring.id,
          taskId: task.id,
        });
      },
    },
    {
      what: "an account type change",
      add: async (w) =>
        w.insert(w.s.memberAccountTypeChanges, {
          memberId: (await w.member()).id,
          termId: w.fall.id,
          changedOn: "2026-10-01",
        }),
    },
  ];

  it.each(records)(
    "Confirm deleting a term with only $what is refused naming it, and the term stays",
    async ({ add, usage }) => {
      const w = await adminWorld();
      await add(w);

      const found = await w.termUsage(w.db, w.fall.id);
      expect(found).toHaveLength(1);
      if (usage) expect(found).toEqual([usage]);

      const r = await w.deleteTerm(w.db, w.actor, { termId: w.fall.id });
      expect(r.ok).toBe(false);
      expect(r.error).toBe("invalid-input");
      // Named as the list names it, with its count when it has one.
      const { label, count } = found[0];
      expect(JSON.stringify(r.fieldErrors.termId)).toContain(
        count === undefined ? label : `${count} ${label}`,
      );
      expect(await w.byName("Fall 2026")).toBeDefined();
      expect(await w.auditRows()).toEqual([]);
    },
  );
});

describe("the chapter-setup feature switch", () => {
  it("Confirm every term action answers not found while chapter-setup is off, even for an admin, and nothing changes", async () => {
    const w = await world();
    await w.switchState("off");
    const me = await w.admin();
    const actor = w.asActor(me);
    const before = await w.terms();
    for (const r of [
      await w.createTerm(w.db, actor, summer),
      await w.updateTerm(w.db, actor, { termId: w.fall.id, isCurrent: true }),
      await w.changeTermDates(w.db, actor, {
        termId: w.spring.id,
        startsOn: "2027-01-19",
        endsOn: "2027-05-08",
      }),
      await w.deleteTerm(w.db, actor, { termId: w.fall.id }),
    ]) {
      expect(r).toEqual({ ok: false, error: "not-found" });
    }
    expect(await w.terms()).toEqual(before);
    expect(await w.auditRows()).toEqual([]);
  });
});
