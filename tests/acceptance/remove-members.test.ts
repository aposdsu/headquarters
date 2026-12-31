/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for removing a member from the chapter and restoring them,
// server side: the actions, sign-in, what history stays, the last-admin refusal,
// who may and the feature switch. Vitest + PGlite. The screens are in
// remove-members.spec.ts and remove-members.switches-off.spec.ts (Playwright).
//
// The interface these tests build to:
//   server/actions/members.ts
//     removeMember(db, actor, { memberId: uuid }), action name "members.remove"
//     restoreMember(db, actor, { memberId: uuid }), action name "members.restore"
//     Both need the permission "remove-members" and sit behind the feature
//     switch "remove-members". Success is { ok: true }; each writes one audit
//     entry naming the actor and the member.
//     Removing: in one transaction the member's sessions are deleted, they
//     can no longer sign in, their positions in the current term end (the
//     summary the confirmation shows: they don't come back on restore), and
//     they stop counting among the people who can change permissions. Their
//     records (past terms' positions, credit, account types) and name stay.
//     Restoring lets them sign in again with the password they had.
//   A status (account type) deleted while they were away: restoreMember
//     answers "invalid-input" under fieldErrors.accountTypeId and they stay
//     removed, until it's called with `accountTypeId`, a status that isn't
//     deleted. That is theirs then in each term that hasn't ended where theirs
//     was deleted; past terms keep the old one. With none of theirs deleted,
//     `accountTypeId` isn't needed and is ignored.
//     Choosing that new status also needs "change-a-members-status": without
//     it restoreMember answers "invalid-input" under fieldErrors[""], with or
//     without an `accountTypeId`. With it, a second audit entry records the
//     change of status.
//     Restoring someone already restored is ok with data.changed false, writes
//     nothing and saves no status.
//   Last-admin: removing the only person who can change permissions is refused
//     as { ok: false, error: "invalid-input" } with the one message of the
//     other last-admin refusals, and nothing changes.
//   feature "remove-members" in server/features/list.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Each test makes accounts with real password hashes and signs in several
// times, which is slow.
vi.setConfig({ testTimeout: 120_000 });

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const ORIGIN = "http://localhost:3000";
const PASSWORD = "a-long-made-up-password-for-tests";
const PERMISSION = "remove-members";

let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = {
    APP_SWITCHES: process.env.APP_SWITCHES,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
  };
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_SECRET = "test-secret-0123456789-abcdefghijklmnop";
  process.env.BETTER_AUTH_URL = ORIGIN;
});

type Opened = { db: any; client: any; close: () => Promise<void> };
const open: Opened[] = [];
afterEach(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

let nextIp = 10;
const freshIp = () => `198.51.100.${nextIp++}`;

async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { createAuth } = await load("@root/server/auth.ts");
  const { createAccount } = await load("@root/server/accounts.ts");
  const actions = await load("@root/server/actions/members.ts");
  const { whoCanChangePermissions } = await load(
    "@root/server/permissions/last-admin.ts",
  );
  (await load("@root/server/clock.ts")).pinClock(
    new Date("2027-02-10T20:00:00Z"),
  );
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  const auth = createAuth(db);

  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const spring = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const fall = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-11",
  });
  await insert(s.featureSwitches, {
    name: "remove-members",
    state: "everyone",
  });
  await insert(s.featureSwitches, { name: "roster", state: "everyone" });
  const group = await insert(s.groups, { name: "Service" });

  let n = 0;
  const member = async (lastName = `Rivera${++n}`) => {
    const email = `member${++n}@example.test`;
    const { id: accountId } = await createAccount(db, {
      email,
      password: PASSWORD,
      name: `Pat ${lastName}`,
    });
    const m = await insert(s.members, {
      firstName: "Pat",
      lastName,
      email,
      accountId,
    });
    return { id: m.id, accountId, email, lastName, name: `Pat ${lastName}` };
  };
  const grantOnly = async (...permissions: string[]) => {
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
  const admin = async () => {
    const m = await member();
    await insert(s.admins, { memberId: m.id });
    return m;
  };
  const position = async (name: string) =>
    insert(s.positions, { groupId: group.id, name });

  const signIn = (email: string, password: string) =>
    auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          "x-forwarded-for": freshIp(),
        },
        body: JSON.stringify({ email, password }),
      }),
    ) as Promise<Response>;
  const cookieHeader = (res: Response) =>
    res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0]!)
      .filter((c) => !/session_data/.test(c))
      .join("; ");
  const hasSession = async (cookie: string) => {
    const res: Response = await auth.handler(
      new Request(`${ORIGIN}/api/auth/get-session`, {
        headers: { cookie, origin: ORIGIN },
      }),
    );
    const body = await res.json().catch(() => null);
    return res.status === 200 && !!body?.user;
  };
  const sessionCount = async (accountId: string) =>
    (await db.select().from(s.sessions)).filter(
      (r: any) => r.userId === accountId,
    ).length;
  const auditRows = async () => (await db.select().from(s.auditLog)) as any[];
  const holders = async (memberId: string) =>
    (await db.select().from(s.positionHolders)).filter(
      (r: any) => r.memberId === memberId,
    ) as any[];
  const remove = (actorId: string | null, memberId: string) =>
    actions.removeMember(db, actorId ? { memberId: actorId } : null, {
      memberId,
    });
  const restore = (
    actorId: string | null,
    memberId: string,
    accountTypeId?: string,
  ) =>
    actions.restoreMember(db, actorId ? { memberId: actorId } : null, {
      memberId,
      ...(accountTypeId ? { accountTypeId } : {}),
    });
  const canChange = async () => [...(await whoCanChangePermissions(db))];

  return {
    ...t,
    s,
    insert,
    spring,
    fall,
    member,
    grantOnly,
    admin,
    position,
    signIn,
    cookieHeader,
    hasSession,
    sessionCount,
    auditRows,
    holders,
    remove,
    restore,
    canChange,
  };
}

describe("Removing a member", () => {
  it("Confirm an officer with the permission removes a member: they are signed out on every device, can't sign in, and other members' sessions stay", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member();
    const bystander = await w.member();
    const a = await w.signIn(target.email, PASSWORD);
    const b = await w.signIn(target.email, PASSWORD);
    const c = await w.signIn(bystander.email, PASSWORD);
    expect(await w.sessionCount(target.accountId)).toBe(2);

    const r = await w.remove(officer.id, target.id);
    expect(r.ok, JSON.stringify(r)).toBe(true);

    expect(await w.sessionCount(target.accountId)).toBe(0);
    expect(await w.hasSession(w.cookieHeader(a))).toBe(false);
    expect(await w.hasSession(w.cookieHeader(b))).toBe(false);
    expect(await w.hasSession(w.cookieHeader(c))).toBe(true);

    const again = await w.signIn(target.email, PASSWORD);
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect(again.headers.getSetCookie().join("")).not.toMatch(/session_token/);
    expect(await w.sessionCount(target.accountId)).toBe(0);
    expect((await w.signIn(bystander.email, PASSWORD)).status).toBe(200);
  });

  it("Confirm one audit entry records who removed the member and the member's name", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member("Okafor");
    const before = (await w.auditRows()).length;

    expect((await w.remove(officer.id, target.id)).ok).toBe(true);

    const fresh = (await w.auditRows()).slice(before);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({
      actorMemberId: officer.id,
      action: "members.remove",
    });
    expect(`${fresh[0].recordName} ${fresh[0].summary}`).toContain(
      "Pat Okafor",
    );
  });

  it("Confirm a removed member's name, past positions, credit and account type stay for reports, while this term's positions end", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member("Okafor");
    const past = await w.position("Historian");
    const current = await w.position("Chair");
    await w.insert(w.s.positionHolders, {
      positionId: past.id,
      memberId: target.id,
      termId: w.fall.id,
    });
    await w.insert(w.s.positionHolders, {
      positionId: current.id,
      memberId: target.id,
      termId: w.spring.id,
    });
    const type = await w.insert(w.s.accountTypes, { name: "Active" });
    await w.db.insert(w.s.memberAccountTypes).values({
      memberId: target.id,
      termId: w.fall.id,
      accountTypeId: type.id,
    });
    const requirement = await w.insert(w.s.requirements, {
      name: "Service hours",
      color: "blue",
      kind: "hours",
    });
    await w.db.insert(w.s.requirementTerms).values({
      requirementId: requirement.id,
      termId: w.fall.id,
    });
    await w.insert(w.s.credits, {
      requirementId: requirement.id,
      termId: w.fall.id,
      memberId: target.id,
      amount: 3,
    });

    expect((await w.remove(officer.id, target.id)).ok).toBe(true);

    const [row] = (await w.db.select().from(w.s.members)).filter(
      (m: any) => m.id === target.id,
    );
    expect(row).toMatchObject({ firstName: "Pat", lastName: "Okafor" });
    expect(
      (await w.db.select().from(w.s.credits)).filter(
        (c: any) => c.memberId === target.id,
      ),
    ).toHaveLength(1);
    expect(
      (await w.db.select().from(w.s.memberAccountTypes)).filter(
        (c: any) => c.memberId === target.id && c.termId === w.fall.id,
      ),
    ).toHaveLength(1);
    const held = await w.holders(target.id);
    expect(held.map((h: any) => h.termId)).toEqual([w.fall.id]);

    // Restoring doesn't bring this term's position back.
    expect((await w.restore(officer.id, target.id)).ok).toBe(true);
    expect((await w.holders(target.id)).map((h: any) => h.termId)).toEqual([
      w.fall.id,
    ]);
  });

  it("Confirm a removed member stops counting among the people who can change permissions", async () => {
    const w = await world();
    const keeper = await w.admin();
    const leaving = await w.admin();
    expect(await w.canChange()).toEqual(
      expect.arrayContaining([keeper.id, leaving.id]),
    );

    // An admin removes them, since it changes who can change permissions.
    expect((await w.remove(keeper.id, leaving.id)).ok).toBe(true);

    const who = await w.canChange();
    expect(who).toContain(keeper.id);
    expect(who).not.toContain(leaving.id);
  });
});

describe("Removing the last person who can change permissions", () => {
  it("Confirm removing the only admin is refused with the one last-admin message and nothing changes", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const only = await w.admin();
    await w.signIn(only.email, PASSWORD);
    const audit = (await w.auditRows()).length;

    const r = await w.remove(officer.id, only.id);

    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(r)).toContain(
      `The app can't do this. ${only.name} is the only person who can change permissions.`,
    );
    expect(JSON.stringify(r)).toContain("Make someone else an admin first.");
    expect(await w.sessionCount(only.accountId)).toBe(1);
    expect(await w.auditRows()).toHaveLength(audit);
    expect(await w.canChange()).toContain(only.id);
    expect((await w.signIn(only.email, PASSWORD)).status).toBe(200);
  });

  it("Confirm removing one of two admins works, and then removing the other is refused, because the removed one no longer counts", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const first = await w.admin();
    const second = await w.admin();

    // The other admin removes the first, since it changes who can change
    // permissions.
    expect((await w.remove(second.id, first.id)).ok).toBe(true);
    const r = await w.remove(officer.id, second.id);

    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(r)).toContain(second.name);
    expect(await w.canChange()).toEqual([second.id]);
  });

  it("Confirm removing the only person given Change permissions through a role is refused too", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const only = await w.grantOnly("change-permissions");
    const r = await w.remove(officer.id, only.id);
    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    expect(await w.canChange()).toEqual([only.id]);
  });
});

describe("Restoring a member", () => {
  it("Confirm an officer restores a removed member and they can sign in again with their old password, with one audit entry", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member("Okafor");
    expect((await w.remove(officer.id, target.id)).ok).toBe(true);
    expect(
      (await w.signIn(target.email, PASSWORD)).status,
    ).toBeGreaterThanOrEqual(400);
    const before = (await w.auditRows()).length;

    const r = await w.restore(officer.id, target.id);
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const login = await w.signIn(target.email, PASSWORD);
    expect(login.status).toBe(200);
    expect(login.headers.getSetCookie().join("\n")).toMatch(
      /session_token=[^;\s]+/,
    );
    const fresh = (await w.auditRows()).slice(before);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({
      actorMemberId: officer.id,
      action: "members.restore",
    });
    expect(`${fresh[0].recordName} ${fresh[0].summary}`).toContain(
      "Pat Okafor",
    );
  });
});

describe("Restoring a member whose status was deleted", () => {
  /**
   * A removed member who had "Gone" in Fall 2026 (over), Spring 2027 (running)
   * and Summer 2027, and "Kept" in Fall 2027.
   */
  async function away(permissions = [PERMISSION, "change-a-members-status"]) {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const officer = await w.grantOnly(...permissions);
    const target = await w.member("Okafor");
    const term = (name: string, startsOn: string, endsOn: string) =>
      w.insert(w.s.terms, { name, startsOn, endsOn });
    const summer = await term("Summer 2027", "2027-06-01", "2027-07-30");
    const later = await term("Fall 2027", "2027-08-23", "2027-12-17");
    const status = (name: string) => w.insert(w.s.accountTypes, { name });
    const gone = await status("Gone");
    const kept = await status("Kept");
    const next = await status("Next");
    for (const [termId, accountTypeId] of [
      [w.fall.id, gone.id],
      [w.spring.id, gone.id],
      [summer.id, gone.id],
      [later.id, kept.id],
    ]) {
      await w.db.insert(w.s.memberAccountTypes).values({
        memberId: target.id,
        termId,
        accountTypeId,
      });
    }
    expect((await w.remove(officer.id, target.id)).ok).toBe(true);
    const remove = (id: string) =>
      w.db
        .update(w.s.accountTypes)
        .set({ deletedAt: new Date("2027-02-10T20:00:00Z") })
        .where(eq(w.s.accountTypes.id, id));
    const statuses = async () =>
      Object.fromEntries(
        (await w.db.select().from(w.s.memberAccountTypes))
          .filter((r: any) => r.memberId === target.id)
          .map((r: any) => [r.termId, r.accountTypeId]),
      );
    const stillRemoved = async () =>
      (await w.db.select().from(w.s.members)).find(
        (m: any) => m.id === target.id,
      ).removedAt !== null;
    const had = {
      [w.fall.id]: gone.id,
      [w.spring.id]: gone.id,
      [summer.id]: gone.id,
      [later.id]: kept.id,
    };
    return {
      ...w,
      officer,
      target,
      summer,
      gone,
      kept,
      next,
      had,
      deleteStatus: remove,
      statuses,
      stillRemoved,
    };
  }

  it("Confirm they stay removed until a status that isn't deleted is chosen", async () => {
    const w = await away();
    await w.deleteStatus(w.gone.id);
    const audit = (await w.auditRows()).length;

    for (const choice of [undefined, w.gone.id]) {
      const r = await w.restore(w.officer.id, w.target.id, choice);
      expect(r).toMatchObject({ ok: false, error: "invalid-input" });
      expect(r.fieldErrors.accountTypeId).toEqual(["Choose a status."]);
    }
    expect(await w.stillRemoved()).toBe(true);
    expect(await w.statuses()).toEqual(w.had);
    expect(await w.auditRows()).toHaveLength(audit);
    expect(
      (await w.signIn(w.target.email, PASSWORD)).status,
    ).toBeGreaterThanOrEqual(400);
  });

  it("Confirm without Change a member's status they can't be restored once their status was deleted, whatever status is sent", async () => {
    const w = await away([PERMISSION]);
    await w.deleteStatus(w.gone.id);
    const audit = (await w.auditRows()).length;

    for (const choice of [undefined, w.next.id, w.gone.id]) {
      const r = await w.restore(w.officer.id, w.target.id, choice);
      expect(r).toMatchObject({ ok: false, error: "invalid-input" });
      expect(r.fieldErrors[""]).toEqual([
        "Their status, Gone, was deleted, and you can't give them another. Ask an admin to restore them.",
      ]);
    }
    expect(await w.stillRemoved()).toBe(true);
    expect(await w.statuses()).toEqual(w.had);
    expect(await w.auditRows()).toHaveLength(audit);
  });

  it("Confirm restoring with a new status writes two entries on the member, and restoring without one writes one", async () => {
    for (const deleted of [true, false]) {
      const w = await away();
      if (deleted) await w.deleteStatus(w.gone.id);
      const before = new Set((await w.auditRows()).map((a: any) => a.id));
      const r = await w.restore(
        w.officer.id,
        w.target.id,
        deleted ? w.next.id : undefined,
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
      const fresh = (await w.auditRows()).filter((a: any) => !before.has(a.id));
      expect(fresh.map((a: any) => a.summary).sort()).toEqual(
        deleted
          ? ["Changed a member's status to Next", "Restored a removed member"]
          : ["Restored a removed member"],
      );
      for (const entry of fresh) {
        expect(entry).toMatchObject({
          actorMemberId: w.officer.id,
          recordId: w.target.id,
        });
      }
    }
  });

  it("Confirm restoring someone already restored changes nothing, writes no entry and saves no status sent with it", async () => {
    const w = await away();
    await w.deleteStatus(w.gone.id);
    expect((await w.restore(w.officer.id, w.target.id, w.next.id)).ok).toBe(
      true,
    );
    const statuses = await w.statuses();
    const audit = (await w.auditRows()).length;

    for (const choice of [undefined, w.kept.id]) {
      const r = await w.restore(w.officer.id, w.target.id, choice);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(r.data).toMatchObject({ changed: false });
    }
    expect(await w.statuses()).toEqual(statuses);
    expect(await w.auditRows()).toHaveLength(audit);
  });

  it("Confirm the chosen status replaces the deleted one in each term that hasn't ended, and past terms keep the old one", async () => {
    const w = await away();
    await w.deleteStatus(w.gone.id);
    const r = await w.restore(w.officer.id, w.target.id, w.next.id);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.stillRemoved()).toBe(false);
    expect(await w.statuses()).toEqual({
      ...w.had,
      [w.spring.id]: w.next.id,
      [w.summer.id]: w.next.id,
    });
  });

  it("Confirm with their status still there Remove members is enough to restore them, and a choice sent anyway changes nothing", async () => {
    for (const sendOne of [false, true]) {
      const w = await away([PERMISSION]);
      const r = await w.restore(
        w.officer.id,
        w.target.id,
        sendOne ? w.next.id : undefined,
      );
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(await w.statuses()).toEqual(w.had);
    }
  });
});

describe("Who may remove and restore", () => {
  it("Confirm a member without the permission is refused on the server for both actions, and nothing changes", async () => {
    const w = await world();
    const plain = await w.member();
    const rosterOnly = await w.grantOnly("manage-the-roster");
    const target = await w.member();
    const removed = await w.member();
    const officer = await w.grantOnly(PERMISSION);
    expect((await w.remove(officer.id, removed.id)).ok).toBe(true);
    await w.signIn(target.email, PASSWORD);
    const audit = (await w.auditRows()).length;

    for (const actor of [plain, rosterOnly]) {
      expect(await w.remove(actor.id, target.id)).toMatchObject({
        ok: false,
        error: "forbidden",
      });
      expect(await w.restore(actor.id, removed.id)).toMatchObject({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.remove(null, target.id)).toMatchObject({
      ok: false,
      error: "not-signed-in",
    });
    expect(await w.restore(null, removed.id)).toMatchObject({
      ok: false,
      error: "not-signed-in",
    });

    expect(await w.sessionCount(target.accountId)).toBe(1);
    expect(await w.auditRows()).toHaveLength(audit);
    expect(
      (await w.signIn(removed.email, PASSWORD)).status,
    ).toBeGreaterThanOrEqual(400);
  });

  it("Confirm a member who doesn't exist answers not found, and input that isn't a member id is refused as invalid", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const audit = (await w.auditRows()).length;
    const nobody = "00000000-0000-4000-8000-000000000000";
    expect(await w.remove(officer.id, nobody)).toMatchObject({
      ok: false,
      error: "not-found",
    });
    expect(await w.restore(officer.id, nobody)).toMatchObject({
      ok: false,
      error: "not-found",
    });
    expect(await w.remove(officer.id, "not-an-id")).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect(await w.auditRows()).toHaveLength(audit);
  });
});

describe("The feature switch", () => {
  it("Confirm with the remove-members switch off both actions answer not found for an officer who has the permission, and change nothing", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member();
    await w.signIn(target.email, PASSWORD);
    await w.client.query(
      "update feature_switch set state = 'off' where name = 'remove-members'",
    );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const audit = (await w.auditRows()).length;

    expect(await w.remove(officer.id, target.id)).toMatchObject({
      ok: false,
      error: "not-found",
    });
    expect(await w.restore(officer.id, target.id)).toMatchObject({
      ok: false,
      error: "not-found",
    });

    expect(await w.sessionCount(target.accountId)).toBe(1);
    expect(await w.auditRows()).toHaveLength(audit);
    expect((await w.signIn(target.email, PASSWORD)).status).toBe(200);
  });

  it("Confirm the remove-members switch is in the fixed list of feature switches", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    expect(
      FEATURES.find((f: any) => f.name === "remove-members"),
      "a switch named remove-members",
    ).toBeTruthy();
  });
});
