// Acceptance tests for the recovery command. No screen, so these
// are Vitest integration tests (PGlite) plus one spawn of scripts/recover.ts.
// Project modules are loaded with load() so a missing module fails only the
// test that needs it, with a plain "cannot find" message.
//
// "Two-step sign-in must be set up at first sign-in" means the system admin
// has twoFactorEnabled = false and no systemAdminTwoFactors row.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any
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

async function world() {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { recoverSystemAdmin, RecoveryError } = await load(
    "@root/server/recovery.ts",
  );
  const { verifyPassword } = await load("better-auth/crypto");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  const recover = (o: { email?: string; reset?: boolean }) =>
    recoverSystemAdmin(db, o);
  const accountsRows = async () => db.select().from(s.accounts);
  const adminRows = async () => db.select().from(s.systemAdmins);
  const adminMethodFor = async (id: string) =>
    (
      await db
        .select()
        .from(s.systemAdminSignInMethods)
        .where(eq(s.systemAdminSignInMethods.userId, id))
    ).find((m: { providerId: string }) => m.providerId === "credential");
  const methodFor = async (id: string) =>
    (
      await db
        .select()
        .from(s.signInMethods)
        .where(eq(s.signInMethods.userId, id))
    ).find((m: { providerId: string }) => m.providerId === "credential");
  const audit = async () => db.select().from(s.auditLog);
  const snapshot = async () =>
    JSON.stringify([
      await db.select().from(s.accounts),
      await db.select().from(s.signInMethods),
      await db.select().from(s.twoFactors),
      await db.select().from(s.sessions),
      await db.select().from(s.systemAdmins),
      await db.select().from(s.systemAdminSignInMethods),
      await db.select().from(s.systemAdminTwoFactors),
      await db.select().from(s.systemAdminSessions),
      await db.select().from(s.auditLog),
    ]);
  return {
    s,
    db,
    recover,
    RecoveryError,
    verifyPassword,
    accountsRows,
    adminRows,
    adminMethodFor,
    methodFor,
    audit,
    snapshot,
  };
}

/** Create the system admin, then give it two-step sign-in and a session, as if in use. */
async function adminInUse(w: Awaited<ReturnType<typeof world>>) {
  const first = await w.recover({ email: "Admin@Example.test" });
  const now = new Date();
  await w.db.insert(w.s.systemAdminTwoFactors).values({
    id: "tf1",
    secret: "enc-secret",
    backupCodes: "enc-codes",
    userId: first.systemAdminId,
  });
  await w.db
    .update(w.s.systemAdmins)
    .set({ twoFactorEnabled: true })
    .where(eq(w.s.systemAdmins.id, first.systemAdminId));
  await w.db.insert(w.s.systemAdminSessions).values({
    id: "sess1",
    token: "tok1",
    userId: first.systemAdminId,
    expiresAt: new Date(now.getTime() + 86_400_000),
    createdAt: now,
    updatedAt: now,
  });
  return first;
}

describe("Recovery command", () => {
  it("creates the first system admin when none exists, with a one-time password and two-step sign-in still to set up, and no member account", async () => {
    const w = await world();
    const r = await w.recover({ email: "Admin@Example.test" });

    expect(r.created).toBe(true);
    expect(r.email).toBe("admin@example.test");
    expect(r.password.length).toBeGreaterThanOrEqual(12);

    const rows = await w.adminRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: r.systemAdminId,
      email: "admin@example.test",
      twoFactorEnabled: false,
      addedBySystemAdminId: null,
    });
    expect(await w.accountsRows()).toHaveLength(0);
    expect(await w.db.select().from(w.s.systemAdminTwoFactors)).toHaveLength(0);

    const method = await w.adminMethodFor(r.systemAdminId);
    expect(method).toBeTruthy();
    expect(
      await w.verifyPassword({ hash: method.password, password: r.password }),
    ).toBe(true);
    expect(
      await w.verifyPassword({ hash: method.password, password: "wrong" }),
    ).toBe(false);
  });

  it("refuses to create without an email, changing nothing", async () => {
    const w = await world();
    await expect(w.recover({})).rejects.toBeInstanceOf(w.RecoveryError);
    expect(await w.adminRows()).toHaveLength(0);
    expect(await w.audit()).toHaveLength(0);
  });

  it("refuses when a system admin exists and reset is not asked for, saying how to add or reset one, changing nothing", async () => {
    const w = await world();
    await adminInUse(w);
    const before = await w.snapshot();
    await expect(w.recover({ email: "other@example.test" })).rejects.toThrow(
      "System admins already exist. Add one from the System admins page, or reset one with --reset --email <address>.",
    );
    await expect(w.recover({})).rejects.toBeInstanceOf(w.RecoveryError);
    expect(await w.snapshot()).toBe(before);
  });

  it("with reset and the email, gives that system admin a new password and sends two-step sign-in and sessions back to scratch", async () => {
    const w = await world();
    const first = await adminInUse(w);
    const r = await w.recover({ reset: true, email: "ADMIN@example.test" });

    expect(r.created).toBe(false);
    expect(r.systemAdminId).toBe(first.systemAdminId);
    expect(r.password).not.toBe(first.password);

    const method = await w.adminMethodFor(first.systemAdminId);
    expect(
      await w.verifyPassword({ hash: method.password, password: r.password }),
    ).toBe(true);
    expect(
      await w.verifyPassword({
        hash: method.password,
        password: first.password,
      }),
    ).toBe(false);

    const [admin] = await w.adminRows();
    expect(admin.twoFactorEnabled).toBe(false);
    expect(await w.db.select().from(w.s.systemAdminTwoFactors)).toHaveLength(0);
    expect(await w.db.select().from(w.s.systemAdminSessions)).toHaveLength(0);
  });

  it("with reset and no email, resets the only system admin, and refuses when there are two", async () => {
    const w = await world();
    const first = await adminInUse(w);
    const r = await w.recover({ reset: true });
    expect(r.systemAdminId).toBe(first.systemAdminId);

    const now = new Date();
    await w.db.insert(w.s.systemAdmins).values({
      id: "second",
      name: "second",
      email: "second@example.test",
      emailVerified: true,
      twoFactorEnabled: true,
      createdAt: now,
      updatedAt: now,
    });
    const before = await w.snapshot();
    await expect(w.recover({ reset: true })).rejects.toBeInstanceOf(
      w.RecoveryError,
    );
    expect(await w.snapshot()).toBe(before);
  });

  it("with reset, touches only the one asked for", async () => {
    const w = await world();
    const first = await adminInUse(w);
    const now = new Date();
    await w.db.insert(w.s.systemAdmins).values({
      id: "second",
      name: "second",
      email: "second@example.test",
      emailVerified: true,
      twoFactorEnabled: true,
      createdAt: now,
      updatedAt: now,
    });
    await w.db.insert(w.s.systemAdminSessions).values({
      id: "sess2",
      token: "tok2",
      userId: "second",
      expiresAt: new Date(now.getTime() + 86_400_000),
      createdAt: now,
      updatedAt: now,
    });
    await w.recover({ reset: true, email: "second@example.test" });
    const rows = await w.adminRows();
    const byId = (id: string) => rows.find((r: { id: string }) => r.id === id);
    expect(byId("second").twoFactorEnabled).toBe(false);
    expect(byId(first.systemAdminId).twoFactorEnabled).toBe(true);
    const left = await w.db.select().from(w.s.systemAdminSessions);
    expect(left.map((x: { id: string }) => x.id)).toEqual(["sess1"]);
  });

  it("refuses to reset an email no system admin has, or when none exists, changing nothing", async () => {
    const w = await world();
    const empty = await w.snapshot();
    await expect(
      w.recover({ reset: true, email: "admin@example.test" }),
    ).rejects.toBeInstanceOf(w.RecoveryError);
    expect(await w.snapshot()).toBe(empty);

    await adminInUse(w);
    const before = await w.snapshot();
    await expect(
      w.recover({ reset: true, email: "nobody@example.test" }),
    ).rejects.toBeInstanceOf(w.RecoveryError);
    expect(await w.snapshot()).toBe(before);
  });

  it("never touches a member who has the same email, on creating or on resetting", async () => {
    const w = await world();
    const { createAccount } = await load("@root/server/accounts.ts");
    await createAccount(w.db, {
      email: "admin@example.test",
      password: "a-long-made-up-password-for-tests",
      name: "Pat Member",
    });
    const members = async () =>
      JSON.stringify([
        await w.db.select().from(w.s.accounts),
        await w.db.select().from(w.s.signInMethods),
        await w.db.select().from(w.s.twoFactors),
        await w.db.select().from(w.s.sessions),
      ]);
    const before = await members();
    await w.recover({ email: "admin@example.test" });
    await w.recover({ reset: true, email: "admin@example.test" });
    expect(await members()).toBe(before);
    expect(await w.adminRows()).toHaveLength(1);
  });

  it("writes one audit entry for a creation, saying the recovery command did it and when", async () => {
    const w = await world();
    const r = await w.recover({ email: "admin@example.test" });
    const rows = await w.audit();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorKind: "developer",
      actorMemberId: null,
      action: "system-admin.create",
      recordId: r.systemAdminId,
    });
    expect(rows[0].summary).toMatch(/recovery command/i);
    expect(rows[0].summary).not.toContain(r.password);
    expect(new Date(rows[0].at).getTime()).toBe(PINNED.getTime());
  });

  it("writes one more audit entry for a reset, without the password", async () => {
    const w = await world();
    await adminInUse(w);
    const r = await w.recover({ reset: true });
    const rows = (await w.audit()).filter(
      (a: { action: string }) => a.action === "system-admin.reset",
    );
    expect(await w.audit()).toHaveLength(2);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorKind: "developer",
      actorMemberId: null,
      recordId: r.systemAdminId,
    });
    expect(rows[0].summary).toMatch(/recovery command/i);
    expect(rows[0].summary).not.toContain(r.password);
    expect(new Date(rows[0].at).getTime()).toBe(PINNED.getTime());
  });

  it("stops with a clear message naming DATABASE_URL, printing no password, when run without a database address", () => {
    const root = path.join(import.meta.dirname, "../..");
    const env = { ...process.env };
    delete env.DATABASE_URL;
    const run = spawnSync(
      process.execPath,
      ["scripts/recover.ts", "--email", "admin@example.test"],
      { cwd: root, env, encoding: "utf8", timeout: 60_000 },
    );
    expect(run.status).not.toBe(0);
    expect(run.status).not.toBeNull();
    expect(run.stderr).toContain("DATABASE_URL");
    expect(run.stdout).not.toMatch(/password/i);
  });
});

const APP_URL = "https://hq.example.test";
const PASSWORD = "a chosen password 1";
const PERSON = {
  firstName: "Jordan",
  lastName: "Lee",
  email: "Jordan.Lee@Example.test",
};

async function firstMemberWorld() {
  const w = await world();
  const { addFirstMember, renewFirstMemberLink } = await load(
    "@root/server/recovery.ts",
  );
  const { acceptInvitation } = await load("@root/server/actions/onboarding.ts");
  const { loadAccess } = await load("@root/server/permissions/check.ts");
  await w.db
    .insert(w.s.featureSwitches)
    .values({ name: "invitations", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const add = async (person: Partial<typeof PERSON> = PERSON) =>
    addFirstMember(w.db, person);
  const renew = async () => renewFirstMemberLink(w.db);
  const token = (link: string) => {
    const start = `${APP_URL}/invite/`;
    expect(link.startsWith(start), link).toBe(true);
    return link.slice(start.length);
  };
  const accept = (memberId: string, link: string) =>
    acceptInvitation(
      w.db,
      { memberId },
      { token: token(link), password: PASSWORD },
    );
  const rows = async (table: unknown) => w.db.select().from(table);
  const everything = async () => {
    const tables = [
      w.s.members,
      w.s.admins,
      w.s.invitations,
      w.s.accounts,
      w.s.systemAdmins,
      w.s.signInMethods,
      w.s.outbox,
      w.s.auditLog,
    ];
    const all = [];
    for (const table of tables) all.push(await rows(table));
    return JSON.stringify(all);
  };
  /** That the call is refused and leaves every row as it was. */
  const refused = async (call: () => Promise<unknown>, why?: string) => {
    const before = await everything();
    await expect(call(), why).rejects.toBeInstanceOf(w.RecoveryError);
    expect(await everything(), why).toBe(before);
  };
  return { ...w, add, renew, token, accept, rows, refused, loadAccess };
}

/** One audit entry, by a developer, that names the member and holds no secret. */
function expectDeveloperEntry(
  entry: Record<string, unknown>,
  made: { memberId: string; link: string },
  token: string,
) {
  expect(entry).toMatchObject({
    actorKind: "developer",
    actorMemberId: null,
    recordType: "member",
    recordId: made.memberId,
    recordName: "Jordan Lee",
  });
  const text = JSON.stringify(entry).toLowerCase();
  for (const secret of [made.link, token, PERSON.email]) {
    expect(text).not.toContain(secret.toLowerCase());
  }
}

describe("Adding the first member", () => {
  let savedUrl: string | undefined;
  let savedSwitches: string | undefined;
  beforeEach(() => {
    savedUrl = process.env.BETTER_AUTH_URL;
    savedSwitches = process.env.APP_SWITCHES;
    process.env.BETTER_AUTH_URL = APP_URL;
    delete process.env.APP_SWITCHES;
  });
  afterEach(() => {
    if (savedUrl === undefined) delete process.env.BETTER_AUTH_URL;
    else process.env.BETTER_AUTH_URL = savedUrl;
    if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = savedSwitches;
  });

  it("adds one member as an admin, with a link that makes their account with the password they choose, once", async () => {
    const w = await firstMemberWorld();
    await w.recover({ email: "admin@example.test" });
    const entriesBefore = (await w.audit()).length;

    const made = await w.add();
    expect(made.name).toBe("Jordan Lee");
    expect(made.email.toLowerCase()).toBe("jordan.lee@example.test");
    expect(made.expiresAt).toBeInstanceOf(Date);
    expect(made.expiresAt.getTime()).toBeGreaterThan(PINNED.getTime());

    const members = await w.rows(w.s.members);
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({
      id: made.memberId,
      firstName: "Jordan",
      lastName: "Lee",
      accountId: null,
      removedAt: null,
    });
    expect(members[0].email.toLowerCase()).toBe("jordan.lee@example.test");
    expect((await w.loadAccess(w.db, made.memberId)).isAdmin).toBe(true);
    for (const table of [
      w.s.terms,
      w.s.memberAccountTypes,
      w.s.positionHolders,
      w.s.outbox,
    ]) {
      expect(await w.rows(table)).toHaveLength(0);
    }
    expect(await w.accountsRows()).toHaveLength(0);

    const entries = await w.audit();
    expect(entries).toHaveLength(entriesBefore + 1);
    expectDeveloperEntry(
      entries.find((e: { recordId: string }) => e.recordId === made.memberId) ??
        {},
      made,
      w.token(made.link),
    );

    const accepted = await w.accept(made.memberId, made.link);
    expect(accepted.ok, JSON.stringify(accepted)).toBe(true);
    const [member] = await w.rows(w.s.members);
    const method = await w.methodFor(member.accountId);
    expect(
      await w.verifyPassword({ hash: method.password, password: PASSWORD }),
    ).toBe(true);
    expect((await w.accept(made.memberId, made.link)).ok).toBe(false);
    expect(await w.accountsRows()).toHaveLength(1);
    await w.refused(w.renew, "they've joined");
  });

  it("refuses when there's any member, even one removed or one whose account was deleted", async () => {
    const gone = new Date("2027-01-05T12:00:00Z");
    const cases = {
      "a member": { email: "sam@example.test" },
      "a removed member": { email: "sam@example.test", removedAt: gone },
      "a deleted account": { removedAt: gone, deletedAt: gone },
    };
    for (const [why, extra] of Object.entries(cases)) {
      const w = await firstMemberWorld();
      await w.db
        .insert(w.s.members)
        .values({ firstName: "Sam", lastName: "Park", ...extra });
      await w.refused(() => w.add(), why);
    }
  });

  it("adds only one member when run twice at the same moment", async () => {
    const w = await firstMemberWorld();
    const results = await Promise.allSettled([
      w.add(),
      w.add({ ...PERSON, email: "second@example.test" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    const lost = results.find((r) => r.status === "rejected");
    expect((lost as PromiseRejectedResult).reason).toBeInstanceOf(
      w.RecoveryError,
    );
    expect(await w.rows(w.s.members)).toHaveLength(1);
    expect(await w.rows(w.s.admins)).toHaveLength(1);
    expect(await w.audit()).toHaveLength(1);
  });

  it("refuses a missing or blank name, a missing or wrong email, changing nothing", async () => {
    const w = await firstMemberWorld();
    await w.recover({ email: "admin@example.test" });
    const cases: [string, Partial<typeof PERSON>][] = [
      ["no first name", { ...PERSON, firstName: undefined }],
      ["blank first name", { ...PERSON, firstName: "  " }],
      ["no last name", { ...PERSON, lastName: undefined }],
      ["blank last name", { ...PERSON, lastName: "" }],
      ["no email", { ...PERSON, email: undefined }],
      ["not an email", { ...PERSON, email: "jordan.example.test" }],
    ];
    for (const [why, person] of cases) {
      await w.refused(() => w.add(person), why);
    }
  });

  it("gives a new link, also for one that ran out, and the old one stops working", async () => {
    const w = await firstMemberWorld();
    const first = await w.add();
    const later = new Date(first.expiresAt.getTime() + 60_000);
    (await load("@root/server/clock.ts")).pinClock(later);

    const next = await w.renew();
    expect(next).toMatchObject({
      memberId: first.memberId,
      name: first.name,
      email: first.email,
    });
    expect(next.link).not.toBe(first.link);
    expect(next.expiresAt.getTime()).toBeGreaterThan(later.getTime());
    expect(await w.rows(w.s.members)).toHaveLength(1);
    expect(await w.rows(w.s.outbox)).toHaveLength(0);
    const entries = await w.audit();
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expectDeveloperEntry(entry, next, w.token(next.link));
      expect(JSON.stringify(entry)).not.toContain(w.token(first.link));
    }

    // Back before the first link's end, so only its replacement stops it.
    (await load("@root/server/clock.ts")).pinClock(PINNED);
    expect((await w.accept(first.memberId, first.link)).ok).toBe(false);
    const accepted = await w.accept(next.memberId, next.link);
    expect(accepted.ok, JSON.stringify(accepted)).toBe(true);
  });

  it("refuses a new link when there's no member or more than one, changing nothing", async () => {
    const w = await firstMemberWorld();
    await w.refused(w.renew, "no member");
    await w.add();
    await w.db.insert(w.s.members).values({
      firstName: "Sam",
      lastName: "Park",
      email: "sam@example.test",
    });
    await w.refused(w.renew, "two members");
  });

  it("stops with a message naming BETTER_AUTH_URL, before connecting and printing no link, when run without the app's address", () => {
    const root = path.join(import.meta.dirname, "../..");
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      // Nothing listens here, so connecting would fail with another message.
      DATABASE_URL: "postgres://nobody@127.0.0.1:9/none",
    };
    delete env.BETTER_AUTH_URL;
    const person = [
      "--first-name",
      PERSON.firstName,
      "--last-name",
      PERSON.lastName,
      "--email",
      PERSON.email,
    ];
    for (const args of [person, ["--new-link"]]) {
      const run = spawnSync(
        process.execPath,
        ["scripts/recover.ts", "--first-member", ...args],
        { cwd: root, env, encoding: "utf8", timeout: 60_000 },
      );
      expect(run.status).not.toBe(0);
      expect(run.status).not.toBeNull();
      expect(run.stderr).toContain("BETTER_AUTH_URL");
      expect(run.stdout).not.toContain("/invite/");
    }
  });
});
