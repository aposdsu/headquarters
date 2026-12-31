/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for deleting a member's account, server side: what is
// removed, what stays, the last-admin refusal, who may, the audit entry and the
// feature switch. Vitest + PGlite. The screens are in delete-account.spec.ts
// and delete-account.switches-off.spec.ts (Playwright).
//
// The interface these tests build to:
//   server/actions/members.ts
//     deleteAccount(db, actor, { memberId: uuid }), action name
//     "members.delete-account". Needs the permission "delete-an-account" (the
//     executive board by default) and sits behind the feature switch
//     "remove-members". Success is { ok: true }.
//     It does what removeMember does first (signed out, can't sign in, this
//     term's positions end; skipped for someone already removed), then in the
//     same transaction deletes the member's personal details: contact email,
//     phone, birthday, pronouns, profile answers, profile
//     photo files (marked deleted) and the Google connections in `account`
//     (provider "google" and "google-calendar"). The member's first and last
//     name, past positions, credit and account types stay.
//     Last admin: refused as { ok: false, error: "invalid-input" } with the
//     same message as removing them, and nothing changes.
//     One audit entry, action "members.delete-account", names the actor and the
//     member's name and holds none of the deleted details.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeR2 } from "./support/fake-r2.ts";

vi.setConfig({ testTimeout: 120_000 });

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const ORIGIN = "http://localhost:3000";
const PASSWORD = "a-long-made-up-password-for-tests";
const PERMISSION = "delete-an-account";
const SECRET_EMAIL = "secret.person@example.test";
const SECRET_PHONE = "555-0142-secret";
const SECRET_ANSWER = "Hometown of Springfield secret";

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
    (await load("@root/server/storage/client.ts")).resetStorage();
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
  (await load("@root/server/clock.ts")).pinClock(
    new Date("2027-02-10T20:00:00Z"),
  );
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  const auth = createAuth(db);
  // Deleting the photo files also deletes their objects, so storage is faked.
  (await load("@root/server/storage/client.ts")).setStorage(
    createFakeR2({ now: () => new Date() }).storage,
  );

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
  const sessionCount = async (accountId: string) =>
    (await db.select().from(s.sessions)).filter(
      (r: any) => r.userId === accountId,
    ).length;
  const auditRows = async () => (await db.select().from(s.auditLog)) as any[];
  const memberRow = async (id: string) =>
    (await db.select().from(s.members)).find((m: any) => m.id === id);
  const del = (actorId: string | null, memberId: string) =>
    actions.deleteAccount(db, actorId ? { memberId: actorId } : null, {
      memberId,
    });
  const remove = (actorId: string, memberId: string) =>
    actions.removeMember(db, { memberId: actorId }, { memberId });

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
    sessionCount,
    auditRows,
    memberRow,
    del,
    remove,
  };
}

/** Gives the member everything the action must delete, and returns what it should leave. */
async function fillPersonalDetails(w: any, target: any) {
  await w.db.$client.query(
    `update members set phone = $2, email = $3, birthday_month = 4,
       birthday_day = 9, pronouns = 'they/them'
     where id = $1`,
    [target.id, SECRET_PHONE, SECRET_EMAIL],
  );
  await w.db.$client.query(`update "user" set image = $2 where id = $1`, [
    target.accountId,
    "https://example.test/secret-photo.jpg",
  ]);
  const field = await w.insert(w.s.profileFields, {
    name: "Hometown",
    kind: "short-text",
    visibility: "everyone",
    whoDecides: "chapter",
    whoEdits: "member-and-officers",
    sortOrder: 1,
  });
  await w.db.insert(w.s.profileAnswers).values({
    memberId: target.id,
    fieldId: field.id,
    value: SECRET_ANSWER,
  });
  for (const providerId of ["google", "google-calendar"]) {
    await w.insert(w.s.signInMethods, {
      id: `${providerId}-${target.id}`,
      accountId: `g-${target.id}`,
      providerId,
      userId: target.accountId,
      refreshToken: "secret-refresh-token",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }
  for (const size of [512, 128]) {
    await w.insert(w.s.storedFiles, {
      key: `profile-photo/${target.id}-${size}`,
      bucket: "b",
      kind: "profile-photo",
      size: 100,
      contentType: "image/jpeg",
      uploadedBy: target.id,
      belongsToType: `member-photo-${size}`,
      belongsToId: target.id,
      confirmedAt: new Date("2027-02-01T00:00:00Z"),
    });
  }
}

describe("Deleting an account", () => {
  it("Confirm deleting an account removes the member from the chapter first: signed out on every device, unable to sign in, with the officer recorded as who removed them", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member("Okafor");
    await w.signIn(target.email, PASSWORD);
    await w.signIn(target.email, PASSWORD);
    expect(await w.sessionCount(target.accountId)).toBe(2);

    const r = await w.del(officer.id, target.id);
    expect(r.ok, JSON.stringify(r)).toBe(true);

    expect(await w.sessionCount(target.accountId)).toBe(0);
    expect(
      (await w.signIn(target.email, PASSWORD)).status,
    ).toBeGreaterThanOrEqual(400);
    const row = await w.memberRow(target.id);
    expect(row.removedAt).toBeTruthy();
    expect(row.removedByMemberId).toBe(officer.id);
  });

  it("Confirm deleting an account deletes contact details, birthday, profile fields, photo and Google connection", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member("Okafor");
    await fillPersonalDetails(w, target);

    expect((await w.del(officer.id, target.id)).ok).toBe(true);

    const row = await w.memberRow(target.id);
    expect(row.email).toBeNull();
    expect(row.phone).toBeNull();
    expect(row.birthdayMonth).toBeNull();
    expect(row.birthdayDay).toBeNull();
    expect(row.pronouns).toBeNull();

    const answers = (await w.db.select().from(w.s.profileAnswers)).filter(
      (a: any) => a.memberId === target.id,
    );
    expect(answers).toHaveLength(0);

    const methods = (await w.db.select().from(w.s.signInMethods)).filter(
      (m: any) =>
        m.userId === target.accountId &&
        ["google", "google-calendar"].includes(m.providerId),
    );
    expect(methods).toHaveLength(0);

    const files = (await w.db.select().from(w.s.storedFiles)).filter(
      (f: any) => f.belongsToId === target.id,
    );
    expect(files).toHaveLength(2);
    for (const f of files) expect(f.deletedAt).toBeTruthy();
    const [account] = (await w.db.select().from(w.s.accounts)).filter(
      (a: any) => a.id === target.accountId,
    );
    expect(account?.image ?? null).toBeNull();
    expect(account?.email ?? null).not.toBe(SECRET_EMAIL);
  });

  it("Confirm a deleted account keeps the name, past positions, credit and account types", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member("Okafor");
    const past = await w.position("Historian");
    await w.insert(w.s.positionHolders, {
      positionId: past.id,
      memberId: target.id,
      termId: w.fall.id,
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

    expect((await w.del(officer.id, target.id)).ok).toBe(true);

    expect(await w.memberRow(target.id)).toMatchObject({
      firstName: "Pat",
      lastName: "Okafor",
    });
    expect(
      (await w.db.select().from(w.s.credits)).filter(
        (c: any) => c.memberId === target.id,
      ),
    ).toHaveLength(1);
    expect(
      (await w.db.select().from(w.s.positionHolders)).filter(
        (h: any) => h.memberId === target.id,
      ),
    ).toHaveLength(1);
    expect(
      (await w.db.select().from(w.s.memberAccountTypes)).filter(
        (c: any) => c.memberId === target.id,
      ),
    ).toHaveLength(1);
  });

  it("Confirm someone already removed from the chapter can have their account deleted, and who removed them is kept", async () => {
    const w = await world();
    const remover = await w.grantOnly("remove-members");
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member("Okafor");
    await fillPersonalDetails(w, target);
    expect((await w.remove(remover.id, target.id)).ok).toBe(true);

    const r = await w.del(officer.id, target.id);
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const row = await w.memberRow(target.id);
    expect(row.removedByMemberId).toBe(remover.id);
    expect(row.email).toBeNull();
    expect(row.phone).toBeNull();
  });
});

describe("The audit log", () => {
  it("Confirm one audit entry records who deleted whom, and holds none of the deleted details", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member("Okafor");
    await fillPersonalDetails(w, target);
    const before = (await w.auditRows()).length;

    expect((await w.del(officer.id, target.id)).ok).toBe(true);

    const fresh = (await w.auditRows()).slice(before);
    const entries = fresh.filter((e) => e.action === "members.delete-account");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actorMemberId: officer.id });
    expect(`${entries[0].recordName} ${entries[0].summary}`).toContain(
      "Pat Okafor",
    );
    const everything = JSON.stringify(fresh);
    for (const secret of [
      SECRET_EMAIL,
      target.email,
      SECRET_PHONE,
      SECRET_ANSWER,
      "secret-refresh-token",
      "secret-photo",
    ]) {
      expect(everything).not.toContain(secret);
    }
  });
});

describe("Deleting the last person who can change permissions", () => {
  it("Confirm deleting the only admin is refused with the last-admin message and nothing changes", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const only = await w.admin();
    await fillPersonalDetails(w, only);
    await w.signIn(only.email, PASSWORD);
    const audit = (await w.auditRows()).length;

    const r = await w.del(officer.id, only.id);

    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(r)).toContain(
      `The app can't do this. ${only.name} is the only person who can change permissions.`,
    );
    expect(await w.sessionCount(only.accountId)).toBe(1);
    expect(await w.auditRows()).toHaveLength(audit);
    const row = await w.memberRow(only.id);
    expect(row.removedAt).toBeNull();
    expect(row.phone).toBe(SECRET_PHONE);
  });

  it("Confirm deleting one of two admins works, and then deleting the other is refused", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const first = await w.admin();
    const second = await w.admin();

    // The other admin deletes the first, since it changes who can change
    // permissions.
    expect((await w.del(second.id, first.id)).ok).toBe(true);
    expect(await w.del(officer.id, second.id)).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
  });
});

describe("Who may delete an account", () => {
  it("Confirm a member without the permission is refused, including one who may only remove members, and nothing changes", async () => {
    const w = await world();
    const plain = await w.member();
    const removeOnly = await w.grantOnly("remove-members");
    const target = await w.member();
    await fillPersonalDetails(w, target);
    await w.signIn(target.email, PASSWORD);
    const audit = (await w.auditRows()).length;

    for (const actor of [plain, removeOnly]) {
      expect(await w.del(actor.id, target.id)).toMatchObject({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.del(null, target.id)).toMatchObject({
      ok: false,
      error: "not-signed-in",
    });

    expect(await w.sessionCount(target.accountId)).toBe(1);
    expect(await w.auditRows()).toHaveLength(audit);
    const row = await w.memberRow(target.id);
    expect(row.removedAt).toBeNull();
    expect(row.phone).toBe(SECRET_PHONE);
  });

  it("Confirm a member who doesn't exist answers not found, and input that isn't a member id is invalid", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    expect(
      await w.del(officer.id, "00000000-0000-4000-8000-000000000000"),
    ).toMatchObject({ ok: false, error: "not-found" });
    expect(await w.del(officer.id, "not-an-id")).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
  });
});

describe("The feature switch", () => {
  it("Confirm with the remove-members switch off deleting an account answers not found for an officer who has the permission, and changes nothing", async () => {
    const w = await world();
    const officer = await w.grantOnly(PERMISSION);
    const target = await w.member();
    await fillPersonalDetails(w, target);
    await w.client.query(
      "update feature_switch set state = 'off' where name = 'remove-members'",
    );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const audit = (await w.auditRows()).length;

    expect(await w.del(officer.id, target.id)).toMatchObject({
      ok: false,
      error: "not-found",
    });

    expect(await w.auditRows()).toHaveLength(audit);
    const row = await w.memberRow(target.id);
    expect(row.phone).toBe(SECRET_PHONE);
    expect(row.removedAt).toBeNull();
  });
});
