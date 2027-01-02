// Acceptance tests for the permission check. There is no
// screen, so these are Vitest integration tests (PGlite), not Playwright.
// Project modules are loaded with load() so a missing module fails only the
// test that needs it, with a plain "cannot find" message.
//
// Dates used below (the chapter's time zone is America/Los_Angeles):
//   last term    2026-08-24 .. 2026-12-18
//   current term 2027-01-19 .. 2027-05-14   (inclusive on both ends)
//   next term    2027-08-23 .. 2027-12-17
// "Today" is pinned to 2027-02-10 unless a test pins another day.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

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

const TERMS = {
  last: { name: "Fall 2026", startsOn: "2026-08-24", endsOn: "2026-12-18" },
  current: {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
  },
  next: { name: "Fall 2027", startsOn: "2027-08-23", endsOn: "2027-12-17" },
};

async function pin(iso: string) {
  (await load("@root/server/clock.ts")).pinClock(new Date(iso));
}

/** A fresh database with the three terms, two account types and three groups. */
async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const check = await load("@root/server/permissions/check.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as {
      id: string;
    };

  // The chapter sets its time zone, as a real chapter would.
  await insert(s.chapterSettings, {
    name: "timeZone",
    value: "America/Los_Angeles",
  });

  const last = await insert(s.terms, { ...TERMS.last, isCurrent: false });
  const current = await insert(s.terms, { ...TERMS.current, isCurrent: true });
  const next = await insert(s.terms, { ...TERMS.next, isCurrent: false });
  const active = await insert(s.accountTypes, { name: "Active" });
  const alumni = await insert(s.accountTypes, { name: "Alumni" });
  const board = await insert(s.groups, {
    name: "Executive Board",
    isExecutiveBoard: true,
  });
  const committee = await insert(s.groups, { name: "Service Committee" });
  const other = await insert(s.groups, { name: "Fellowship Committee" });

  let n = 0;
  const member = (firstName = "Test") =>
    insert(s.members, {
      firstName,
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const position = (groupId: string, name: string) =>
    insert(s.positions, { groupId, name });
  const hold = (positionId: string, memberId: string, termId: string) =>
    insert(s.positionHolders, { positionId, memberId, termId });
  const accountType = (memberId: string, termId: string, typeId: string) =>
    insert(s.memberAccountTypes, {
      memberId,
      termId,
      accountTypeId: typeId,
    });
  const role = async (name: string, permissions: string[]) => {
    const r = await insert(s.roles, { name });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: r.id, permission });
    }
    return r;
  };
  const grant = (
    roleId: string,
    termId: string,
    target: {
      groupId?: string;
      positionId?: string;
      accountTypeId?: string;
      memberId?: string;
    },
  ) => insert(s.grants, { roleId, termId, ...target });
  const makeAdmin = (memberId: string) => insert(s.admins, { memberId });

  const access = (memberId: string) => check.loadAccess(db, memberId);
  /** Loads the member's access, then asks the check. */
  const allowed = async (memberId: string, permission: string) =>
    check.can(await access(memberId), permission) as boolean;

  return {
    ...t,
    s,
    check,
    insert,
    terms: { last, current, next },
    types: { active, alumni },
    groups: { board, committee, other },
    member,
    position,
    hold,
    accountType,
    role,
    grant,
    makeAdmin,
    access,
    allowed,
  };
}

describe("A role granted to a group", () => {
  it("Confirm a member holding a position in a group with a role this term is allowed the role's permissions", async () => {
    await pin("2027-02-10T20:00:00Z");
    const w = await world();
    const secretary = await w.position(w.groups.board.id, "Secretary");
    const holder = await w.member();
    const bystander = await w.member();
    await w.hold(secretary.id, holder.id, w.terms.current.id);
    const role = await w.role("Event helpers", [
      "edit-all-calendars",
      "set-requirements",
    ]);
    await w.grant(role.id, w.terms.current.id, { groupId: w.groups.board.id });

    expect(await w.allowed(holder.id, "edit-all-calendars")).toBe(true);
    expect(await w.allowed(holder.id, "set-requirements")).toBe(true);
    // Only what the role holds.
    expect(await w.allowed(holder.id, "delete-an-account")).toBe(false);
    expect(await w.allowed(holder.id, "change-permissions")).toBe(false);
    // Someone who holds nothing gets nothing.
    expect(await w.allowed(bystander.id, "edit-all-calendars")).toBe(false);
  });

  it("Confirm a group grant reaches holders of any position in the group and nobody in other groups", async () => {
    await pin("2027-02-10T20:00:00Z");
    const w = await world();
    const chair = await w.position(w.groups.committee.id, "Service Chair");
    const helper = await w.position(w.groups.committee.id, "Helper");
    const elsewhere = await w.position(w.groups.other.id, "Fellowship Chair");
    const a = await w.member();
    const b = await w.member();
    const c = await w.member();
    await w.hold(chair.id, a.id, w.terms.current.id);
    await w.hold(helper.id, b.id, w.terms.current.id);
    await w.hold(elsewhere.id, c.id, w.terms.current.id);
    const role = await w.role("Chair role for test", ["edit-all-calendars"]);
    await w.grant(role.id, w.terms.current.id, {
      groupId: w.groups.committee.id,
    });

    expect(await w.allowed(a.id, "edit-all-calendars")).toBe(true);
    expect(await w.allowed(b.id, "edit-all-calendars")).toBe(true);
    expect(await w.allowed(c.id, "edit-all-calendars")).toBe(false);
  });

  it("Confirm can() answers from what was loaded, without asking the database again", async () => {
    await pin("2027-02-10T20:00:00Z");
    const w = await world();
    const pos = await w.position(w.groups.board.id, "Treasurer");
    const holder = await w.member();
    await w.hold(pos.id, holder.id, w.terms.current.id);
    const role = await w.role("Money", ["manage-dues-and-fees"]);
    await w.grant(role.id, w.terms.current.id, { groupId: w.groups.board.id });

    const access = await w.access(holder.id);
    await w.close();
    open.length = 0;
    const answer = w.check.can(access, "manage-dues-and-fees");
    expect(answer).toBe(true);
    expect(w.check.can(access, "edit-all-calendars")).toBe(false);
  });
});

describe("Positions run from their term's start to its last day", () => {
  it("Confirm a position held last term only gives its holder nothing today", async () => {
    await pin("2027-02-10T20:00:00Z");
    const w = await world();
    const treasurer = await w.position(w.groups.board.id, "Treasurer");
    const former = await w.member();
    await w.hold(treasurer.id, former.id, w.terms.last.id);
    const role = await w.role("Money", ["manage-dues-and-fees"]);
    // Granted for last term, and granted for this term: neither reaches them,
    // because they hold nothing in a term that contains today.
    await w.grant(role.id, w.terms.last.id, { positionId: treasurer.id });
    await w.grant(role.id, w.terms.current.id, { positionId: treasurer.id });
    await w.grant(role.id, w.terms.last.id, { groupId: w.groups.board.id });
    await w.grant(role.id, w.terms.current.id, { groupId: w.groups.board.id });

    expect(await w.allowed(former.id, "manage-dues-and-fees")).toBe(false);
  });

  it("Confirm a grant made for last term stops applying to this term's holder", async () => {
    await pin("2027-02-10T20:00:00Z");
    const w = await world();
    const treasurer = await w.position(w.groups.board.id, "Treasurer");
    const holder = await w.member();
    await w.hold(treasurer.id, holder.id, w.terms.current.id);
    const role = await w.role("Money", ["manage-dues-and-fees"]);
    await w.grant(role.id, w.terms.last.id, { positionId: treasurer.id });

    expect(await w.allowed(holder.id, "manage-dues-and-fees")).toBe(false);
  });

  it("Confirm a position's permissions include the term's first and last day, in the chapter's time zone, and stop the day after", async () => {
    const w = await world();
    const treasurer = await w.position(w.groups.board.id, "Treasurer");
    const holder = await w.member();
    await w.hold(treasurer.id, holder.id, w.terms.current.id);
    const role = await w.role("Money", ["manage-dues-and-fees"]);
    await w.grant(role.id, w.terms.current.id, { positionId: treasurer.id });

    const days: [string, boolean, string][] = [
      // 2027-01-18 21:00 in Los Angeles (05:00 UTC on the 19th): not started.
      ["2027-01-19T05:00:00Z", false, "the evening before the first day"],
      // 2027-01-19 01:00 in Los Angeles: first day.
      ["2027-01-19T09:00:00Z", true, "the first day"],
      // 2027-05-14 22:00 in Los Angeles (05:00 UTC on the 15th): still the last day.
      ["2027-05-15T05:00:00Z", true, "the last day, late evening"],
      // 2027-05-15 01:00 in Los Angeles: over.
      ["2027-05-15T09:00:00Z", false, "the day after the last day"],
    ];
    for (const [iso, expected, label] of days) {
      await pin(iso);
      expect(await w.allowed(holder.id, "manage-dues-and-fees"), label).toBe(
        expected,
      );
    }
  });

  it("Confirm next term's holder is refused before next term starts and allowed once it has", async () => {
    await pin("2027-02-10T20:00:00Z");
    const w = await world();
    const treasurer = await w.position(w.groups.board.id, "Treasurer");
    const incoming = await w.member();
    await w.hold(treasurer.id, incoming.id, w.terms.next.id);
    const role = await w.role("Money", ["manage-dues-and-fees"]);
    await w.grant(role.id, w.terms.next.id, { positionId: treasurer.id });
    await w.grant(role.id, w.terms.current.id, { positionId: treasurer.id });
    await w.grant(role.id, w.terms.next.id, { groupId: w.groups.board.id });

    expect(await w.allowed(incoming.id, "manage-dues-and-fees")).toBe(false);

    await pin("2027-08-23T20:00:00Z");
    expect(await w.allowed(incoming.id, "manage-dues-and-fees")).toBe(true);
  });
});

describe("Grants to an account type, a position or one member", () => {
  it("Confirm a role granted to an account type allows members of that type this term and refuses the rest", async () => {
    await pin("2027-02-10T20:00:00Z");
    const w = await world();
    const activeNow = await w.member();
    const alumNow = await w.member();
    const activeLastTermOnly = await w.member();
    const noType = await w.member();
    await w.accountType(activeNow.id, w.terms.current.id, w.types.active.id);
    await w.accountType(alumNow.id, w.terms.current.id, w.types.alumni.id);
    await w.accountType(
      activeLastTermOnly.id,
      w.terms.last.id,
      w.types.active.id,
    );
    const role = await w.role("Store manager", ["manage-the-store"]);
    await w.grant(role.id, w.terms.current.id, {
      accountTypeId: w.types.active.id,
    });

    expect(await w.allowed(activeNow.id, "manage-the-store")).toBe(true);
    expect(await w.allowed(alumNow.id, "manage-the-store")).toBe(false);
    expect(await w.allowed(activeLastTermOnly.id, "manage-the-store")).toBe(
      false,
    );
    expect(await w.allowed(noType.id, "manage-the-store")).toBe(false);
  });

  it("Confirm a role granted to a position allows its holder this term and refuses holders of other positions", async () => {
    await pin("2027-02-10T20:00:00Z");
    const w = await world();
    const treasurer = await w.position(w.groups.board.id, "Treasurer");
    const secretary = await w.position(w.groups.board.id, "Secretary");
    const money = await w.member();
    const notes = await w.member();
    await w.hold(treasurer.id, money.id, w.terms.current.id);
    await w.hold(secretary.id, notes.id, w.terms.current.id);
    const role = await w.role("Treasurer money", [
      "manage-dues-and-fees",
      "manage-the-ledger",
    ]);
    await w.grant(role.id, w.terms.current.id, { positionId: treasurer.id });

    expect(await w.allowed(money.id, "manage-dues-and-fees")).toBe(true);
    expect(await w.allowed(money.id, "manage-the-ledger")).toBe(true);
    expect(await w.allowed(notes.id, "manage-dues-and-fees")).toBe(false);
  });

  it("Confirm a role granted to one member allows only that member this term", async () => {
    await pin("2027-02-10T20:00:00Z");
    const w = await world();
    const chosen = await w.member("Alex");
    const colleague = await w.member("Casey");
    const role = await w.role("Event helpers", ["edit-all-calendars"]);
    await w.grant(role.id, w.terms.current.id, { memberId: chosen.id });
    // A grant for last term to the other member doesn't count today.
    await w.grant(role.id, w.terms.last.id, { memberId: colleague.id });

    expect(await w.allowed(chosen.id, "edit-all-calendars")).toBe(true);
    expect(await w.allowed(colleague.id, "edit-all-calendars")).toBe(false);

    // And it ends with its term.
    await pin("2027-05-15T20:00:00Z");
    expect(await w.allowed(chosen.id, "edit-all-calendars")).toBe(false);
  });
});

describe("The admin role", () => {
  it("Confirm an admin is allowed every permission, with no term, position or grant", async () => {
    // A day that is in none of the terms.
    await pin("2030-06-01T20:00:00Z");
    const w = await world();
    const { PERMISSIONS } = await load("@root/server/permissions/list.ts");
    const admin = await w.member("Admin");
    const regular = await w.member("Regular");
    await w.makeAdmin(admin.id);

    expect(await w.allowed(admin.id, "change-permissions")).toBe(true);
    for (const p of PERMISSIONS as { name: string }[]) {
      expect(await w.allowed(admin.id, p.name), p.name).toBe(true);
    }
    expect(await w.allowed(regular.id, "change-permissions")).toBe(false);
  });

  it("Confirm an admin who holds a position nobody granted anything to is still allowed to change permissions", async () => {
    await pin("2027-02-10T20:00:00Z");
    const w = await world();
    const pos = await w.position(w.groups.other.id, "Historian");
    const admin = await w.member("Admin");
    await w.hold(pos.id, admin.id, w.terms.current.id);
    await w.makeAdmin(admin.id);

    expect(await w.allowed(admin.id, "change-permissions")).toBe(true);
  });

  it("Confirm the list of an admin's permissions shows the admin role as the source", async () => {
    await pin("2027-02-10T20:00:00Z");
    const w = await world();
    const admin = await w.member("Admin");
    await w.makeAdmin(admin.id);

    const listed = w.check.listPermissions(await w.access(admin.id)) as {
      permission: string;
      sources: { kind: string }[];
    }[];
    const entry = listed.find((e) => e.permission === "change-permissions");
    expect(entry, "change-permissions is listed").toBeDefined();
    expect(entry!.sources).toContainEqual({ kind: "admin" });
  });
});

describe("Nothing is decided by a title", () => {
  it("Confirm a member whose position is called President, in a group with no grants, is refused everything", async () => {
    await pin("2027-02-10T20:00:00Z");
    const w = await world();
    const { PERMISSIONS } = await load("@root/server/permissions/list.ts");
    const president = await w.position(w.groups.committee.id, "President");
    const holder = await w.member("Pat");
    await w.hold(president.id, holder.id, w.terms.current.id);
    // Roles and grants exist for other people, so the data isn't empty.
    const role = await w.role("Event helpers", ["edit-all-calendars"]);
    const treasurer = await w.position(w.groups.board.id, "Treasurer");
    await w.grant(role.id, w.terms.current.id, { positionId: treasurer.id });
    await w.grant(role.id, w.terms.current.id, { groupId: w.groups.board.id });

    for (const p of PERMISSIONS as { name: string }[]) {
      expect(await w.allowed(holder.id, p.name), p.name).toBe(false);
    }
    expect(w.check.listPermissions(await w.access(holder.id))).toEqual([]);
  });

  it("Confirm a group called Executive Board that isn't marked as the executive board gets nothing from its name", async () => {
    await pin("2027-02-10T20:00:00Z");
    const w = await world();
    const unmarked = await w.insert(w.s.groups, {
      name: "Executive Board (old)",
      isExecutiveBoard: false,
    });
    const president = await w.position(unmarked.id, "President");
    const holder = await w.member("Pat");
    await w.hold(president.id, holder.id, w.terms.current.id);

    expect(await w.allowed(holder.id, "change-permissions")).toBe(false);
    expect(await w.allowed(holder.id, "edit-all-calendars")).toBe(false);
  });
});

describe("Where each permission comes from", () => {
  it("Confirm listPermissions names every source: group, position, account type and member", async () => {
    await pin("2027-02-10T20:00:00Z");
    const w = await world();
    const treasurer = await w.position(w.groups.board.id, "Treasurer");
    const person = await w.member("Alex");
    await w.hold(treasurer.id, person.id, w.terms.current.id);
    await w.accountType(person.id, w.terms.current.id, w.types.active.id);

    const byGroup = await w.role("Group role", ["edit-all-calendars"]);
    const byPosition = await w.role("Position role", ["manage-dues-and-fees"]);
    const byType = await w.role("Type role", ["manage-the-store"]);
    const byMember = await w.role("Member role", ["set-requirements"]);
    const term = w.terms.current.id;
    await w.grant(byGroup.id, term, { groupId: w.groups.board.id });
    await w.grant(byPosition.id, term, { positionId: treasurer.id });
    await w.grant(byType.id, term, { accountTypeId: w.types.active.id });
    await w.grant(byMember.id, term, { memberId: person.id });
    // A second role giving the same permission through a different route.
    await w.grant(byMember.id, term, { groupId: w.groups.board.id });

    const listed = w.check.listPermissions(await w.access(person.id)) as {
      permission: string;
      sources: Record<string, string>[];
    }[];
    const sourcesOf = (permission: string) =>
      listed.find((e) => e.permission === permission)?.sources ?? [];

    expect(sourcesOf("edit-all-calendars")).toEqual([
      expect.objectContaining({
        kind: "group",
        roleId: byGroup.id,
        roleName: "Group role",
        termId: term,
        groupId: w.groups.board.id,
      }),
    ]);
    expect(sourcesOf("manage-dues-and-fees")).toEqual([
      expect.objectContaining({
        kind: "position",
        roleId: byPosition.id,
        roleName: "Position role",
        termId: term,
        positionId: treasurer.id,
      }),
    ]);
    expect(sourcesOf("manage-the-store")).toEqual([
      expect.objectContaining({
        kind: "account-type",
        roleId: byType.id,
        roleName: "Type role",
        termId: term,
        accountTypeId: w.types.active.id,
      }),
    ]);
    const kinds = sourcesOf("set-requirements")
      .map((s) => s.kind)
      .sort();
    expect(kinds).toEqual(["group", "member"]);
    // Exactly the permissions the member has, no more.
    expect(listed.map((e) => e.permission).sort()).toEqual([
      "edit-all-calendars",
      "manage-dues-and-fees",
      "manage-the-store",
      "set-requirements",
    ]);
  });
});

describe("The fixed list of permissions", () => {
  it("Confirm the list holds HQ's permissions with a label, a heading and default holders, and isPermission knows them", async () => {
    const { PERMISSIONS, isPermission } = await load(
      "@root/server/permissions/list.ts",
    );
    const list = PERMISSIONS as {
      name: string;
      label: string;
      heading: string;
      defaultHolders: unknown;
    }[];
    const names = list.map((p) => p.name);
    expect(new Set(names).size, "names are unique").toBe(names.length);
    for (const p of list) {
      expect(p.name).toMatch(/^[a-z]+(-[a-z]+)*$/);
      expect(p.label.length).toBeGreaterThan(0);
      expect(p.heading.length).toBeGreaterThan(0);
      expect(p.defaultHolders).toBeDefined();
    }
    for (const name of [
      "edit-all-calendars",
      "change-permissions",
      "manage-dues-and-fees",
      "set-requirements",
      "delete-an-account",
    ]) {
      expect(names, name).toContain(name);
    }
    const labelOf = (name: string) => list.find((p) => p.name === name)?.label;
    expect(labelOf("edit-all-calendars")).toBe("Edit all calendars");
    expect(labelOf("change-permissions")).toBe("Change permissions");
    expect(isPermission("edit-all-calendars")).toBe(true);
    expect(isPermission("not-a-permission")).toBe(false);
    expect(isPermission("President")).toBe(false);
  });
});

describe("An unknown permission name fails the type check", () => {
  it("Confirm calling the check with a name outside HQ's list is a type error, and a real name compiles", async () => {
    const id = `${process.pid}-${Date.now()}`;
    const dir = join(root, "tests/acceptance");
    const file = join(dir, `tmp-permission-typecheck-${id}.ts`);
    const config = join(dir, `tmp-permission-typecheck-${id}.tsconfig.json`);
    const lines = [
      `import type { Database } from "../../server/db/index.ts";`,
      `import { can, loadAccess } from "../../server/permissions/check.ts";`,
      ``,
      `declare const db: Database;`,
      ``,
      `export async function realName() {`,
      `  const access = await loadAccess(db, "a-member-id");`,
      `  return can(access, "edit-all-calendars");`,
      `}`,
      ``,
      `export async function unknownName() {`,
      `  const access = await loadAccess(db, "a-member-id");`,
      `  return can(access, "not-a-permission");`,
      `}`,
      ``,
    ];
    const realLine =
      lines.findIndex((l) => l.includes('"edit-all-calendars"')) + 1;
    const badLine =
      lines.findIndex((l) => l.includes('"not-a-permission"')) + 1;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, lines.join("\n"));
      writeFileSync(
        config,
        JSON.stringify({
          extends: "../../tsconfig.json",
          compilerOptions: { incremental: false, noEmit: true, plugins: [] },
          // The repo's own exclude hides tests/acceptance/tmp-*, this file too.
          exclude: [],
          include: [
            `./tmp-permission-typecheck-${id}.ts`,
            "../../next-env.d.ts",
          ],
        }),
      );
      const run = spawnSync(
        process.execPath,
        [
          join(root, "node_modules/typescript/bin/tsc"),
          "-p",
          config,
          "--pretty",
          "false",
        ],
        { cwd: root, encoding: "utf8", timeout: 100_000 },
      );
      const out = `${run.stdout}${run.stderr}`;
      const errors = out
        .split(/\r?\n/)
        .filter((l) => l.includes(`tmp-permission-typecheck-${id}.ts(`));
      expect(
        out,
        "the check module exists (otherwise tsc can't find it)",
      ).not.toMatch(/TS2307/);
      expect(errors, out).toHaveLength(1);
      expect(errors[0]).toContain(`(${badLine},`);
      expect(errors[0]).toContain("not-a-permission");
      expect(errors[0]).toMatch(/error TS2345/);
      expect(errors[0]).not.toContain(`(${realLine},`);
    } finally {
      rmSync(file, { force: true });
      rmSync(config, { force: true });
    }
  }, 120_000);
});

describe("The tables hold the rules", () => {
  it("Confirm a grant names exactly one of a group, position, account type or member", async () => {
    const w = await world();
    const role = await w.role("Any", ["edit-all-calendars"]);
    const m = await w.member();
    const pos = await w.position(w.groups.board.id, "Secretary");
    const term = w.terms.current.id;

    await expect(
      w.insert(w.s.grants, { roleId: role.id, termId: term }),
      "a grant to nobody",
    ).rejects.toThrow();
    await expect(
      w.insert(w.s.grants, {
        roleId: role.id,
        termId: term,
        memberId: m.id,
        positionId: pos.id,
      }),
      "a grant to two targets",
    ).rejects.toThrow();
    const ok = await w.insert(w.s.grants, {
      roleId: role.id,
      termId: term,
      memberId: m.id,
    });
    expect(ok.id).toBeTruthy();
  });

  it("Confirm only one term can be the current term", async () => {
    const w = await world();
    await expect(
      w.insert(w.s.terms, {
        name: "Another",
        startsOn: "2028-01-18",
        endsOn: "2028-05-12",
        isCurrent: true,
      }),
    ).rejects.toThrow();
  });
});

describe("The seeded chapter", () => {
  it("Confirm the made-up chapter holds a grant of each kind and an admin", async () => {
    const { createTestDb } = await load("@root/tests/support/db.ts");
    const { seed } = await load("@root/server/db/seed.ts");
    const t: Opened = await createTestDb();
    open.push(t);
    await seed(t.db);

    const count = async (sql: string) =>
      Number((await t.client.query(sql)).rows[0].n);
    for (const column of [
      "group_id",
      "position_id",
      "account_type_id",
      "member_id",
    ]) {
      expect(
        await count(
          `select count(*) as n from grants where ${column} is not null`,
        ),
        `a seeded grant to a ${column}`,
      ).toBeGreaterThan(0);
    }
    expect(await count(`select count(*) as n from admins`)).toBeGreaterThan(0);
    expect(
      await count(`select count(*) as n from terms where is_current`),
    ).toBe(1);
    expect(
      await count(`select count(*) as n from groups where is_executive_board`),
    ).toBe(1);
  });
});
