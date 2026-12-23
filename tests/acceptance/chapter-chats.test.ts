// Acceptance tests for the "Manage chapter chats" permission: where it sits in
// the list, who gets it, and that it isn't offered while private messages are
// off for everyone, when it would do nothing. Vitest + PGlite. What the setup
// checklist gives and says about it is in setup-checklist.test.ts, and the
// Permissions page's checkbox in a browser is in roles-and-grants.spec.ts.
//
// The interface these tests build to:
//
//   server/permissions/list.ts: "manage-chapter-chats", "Manage chapter chats",
//     under "Telling people things", held at first by "executive-board".
//   server/permissions/offered.ts: hiddenPermissions(db) ->
//     Promise<ReadonlySet<Permission>>, the permissions whose feature is off
//     for everyone. The feature here is the "messages" switch.
//   server/permissions/sources.ts: loadPermissionSources leaves a hidden
//     permission out of what it lists; the permission check still counts it.
//   RoleForm and PositionPermissions take `hidden: string[]` and don't offer
//     those permissions.
//   A migration gives it to every existing role named "Executive board".
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The markup is rendered without a browser, so the form's submit handler is
// noted as the form is made and called directly.
const page = vi.hoisted(() => ({
  submit: null as null | ((e: { preventDefault: () => void }) => void),
  saved: [] as unknown[],
}));
for (const runtime of ["react/jsx-runtime", "react/jsx-dev-runtime"]) {
  vi.doMock(runtime, async () => {
    const real = await vi.importActual<Record<string, unknown>>(runtime);
    const noting = (name: string) => {
      const make = real[name] as ((...args: unknown[]) => unknown) | undefined;
      return (
        make &&
        ((
          type: unknown,
          props: Record<string, unknown>,
          ...rest: unknown[]
        ) => {
          if (type === "form") page.submit = props.onSubmit as never;
          return make(type, props, ...rest);
        })
      );
    };
    return {
      ...real,
      jsx: noting("jsx"),
      jsxs: noting("jsxs"),
      jsxDEV: noting("jsxDEV"),
    };
  });
}
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/permissions",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/(app)/(shell)/permissions/actions.ts", () => ({
  newRole: async (input: unknown) => {
    page.saved.push(input);
    return { ok: true, data: {} };
  },
  saveRole: async (input: unknown) => {
    page.saved.push(input);
    return { ok: true, data: {} };
  },
  removeRole: async () => ({ ok: true, data: {} }),
}));
vi.mock("@/app/(app)/(shell)/groups/actions.ts", () => ({
  addOverride: async () => ({ ok: true }),
  removeOverride: async () => ({ ok: true }),
}));
// A closed dialog renders nothing, so its contents are drawn in place.
vi.mock("@/components/ui/dialog", () => {
  const inside = ({ children }: { children?: ReactNode }) => children ?? null;
  return { Dialog: inside, DialogClose: inside, DialogContent: inside };
});

const NAME = "manage-chapter-chats";
const LABEL = "Manage chapter chats";
const HEADING = "Telling people things";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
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
  page.submit = null;
  page.saved = [];
});

const open: Opened[] = [];
afterEach(async () => {
  (await load("server/clock.ts")).unpinClock();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  while (open.length) await open.pop()!.close();
});

type State = "off" | "some" | "everyone";

async function testDb(): Promise<Opened> {
  const { createTestDb } = await load("tests/support/db.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  return t;
}

/** A chapter in a running term, with the messages switch in the given state. */
async function world(messages: State) {
  const { db } = await testDb();
  const s = await load("server/db/schema.ts");
  (await load("server/clock.ts")).pinClock(new Date("2027-02-10T20:00:00Z"));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  await insert(s.featureSwitches, {
    name: "roles-and-grants",
    state: "everyone",
  });
  await insert(s.featureSwitches, { name: "messages", state: messages });
  await insert(s.chapterSettings, {
    name: "timeZone",
    value: "America/Los_Angeles",
  });
  const term = await insert(s.terms, {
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
  /** A member whose only way to anything is a role with these permissions. */
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };

  const check = await load("server/permissions/check.ts");
  const has = async (memberId: string, permission: string) =>
    check.can(await check.loadAccess(db, memberId), permission) as boolean;

  return { db, s, insert, member, admin, grantedOnly, has };
}

describe("the permission list", () => {
  it("Confirm Manage chapter chats is under Telling people things, after Email a group, and held at first by the executive board", async () => {
    const { PERMISSIONS } = await load("server/permissions/list.ts");
    const list = PERMISSIONS as {
      name: string;
      label: string;
      heading: string;
      defaultHolders: string[];
    }[];
    expect(list.find((p) => p.name === NAME)).toMatchObject({
      label: LABEL,
      heading: HEADING,
      defaultHolders: ["executive-board"],
    });
    const under = list.filter((p) => p.heading === HEADING).map((p) => p.label);
    expect(under.indexOf(LABEL)).toBeGreaterThan(
      under.indexOf("Email a group"),
    );
    expect(under.at(-1)).toBe(LABEL);
  });
});

describe("a chapter already set up", () => {
  /** A migrated database, and a way to run the migration's part again. */
  async function migrating() {
    const t = await testDb();
    const client = (
      t.db as {
        $client: {
          query: (q: string, p?: unknown[]) => Promise<{ rows: unknown[] }>;
          exec: (q: string) => Promise<unknown>;
        };
      }
    ).$client;
    const folder = path.join(import.meta.dirname, "../../drizzle");
    const statements = readdirSync(folder)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .flatMap((f) =>
        readFileSync(path.join(folder, f), "utf8").split(
          "--> statement-breakpoint",
        ),
      )
      .filter((s) => s.includes(NAME));
    expect(statements, `a migration gives ${NAME}`).not.toEqual([]);

    const role = async (name: string) => {
      await client.query(
        "insert into roles (name) values ($1) on conflict do nothing",
        [name],
      );
      const { rows } = await client.query(
        "select id from roles where name = $1",
        [name],
      );
      return (rows[0] as { id: string }).id;
    };
    const exec = await role("Executive board");
    const other = await role("Money team");
    await client.query("delete from role_permissions where permission = $1", [
      NAME,
    ]);

    const migrate = async () => {
      for (const statement of statements) await client.exec(statement);
    };
    const holders = async () => {
      const { rows } = await client.query(
        "select role_id from role_permissions where permission = $1",
        [NAME],
      );
      return (rows as { role_id: string }[]).map((r) => r.role_id);
    };
    const byHand = () =>
      client.query(
        "insert into role_permissions (role_id, permission) values ($1, $2)",
        [exec, NAME],
      );
    return { exec, other, migrate, holders, byHand };
  }

  it("Confirm the migration gives the permission to the Executive board role and to no other role", async () => {
    const w = await migrating();
    await w.migrate();
    expect(await w.holders()).toEqual([w.exec]);
  });

  it("Confirm the migration leaves one copy, without failing, where someone had already added it by hand", async () => {
    const w = await migrating();
    await w.byHand();
    await w.migrate();
    expect(await w.holders()).toEqual([w.exec]);
  });
});

describe("who has it", () => {
  it("Confirm an admin has it and can put it in any role, new or existing, even while messages are off", async () => {
    for (const state of ["off", "everyone"] as const) {
      const w = await world(state);
      const admin = await w.admin();
      expect(await w.has(admin.id, NAME), state).toBe(true);

      const actions = await load("server/actions/roles.ts");
      const read = await load("server/roles.ts");
      const actor = { memberId: admin.id };
      const made = await actions.createRole(w.db, actor, {
        name: "Chat team",
        permissions: [NAME],
      });
      expect(made.ok, JSON.stringify(made)).toBe(true);
      const plain = await actions.createRole(w.db, actor, {
        name: "Helpers",
        permissions: ["email-a-group"],
      });
      const changed = await actions.updateRole(w.db, actor, {
        roleId: plain.data.id,
        name: "Helpers",
        permissions: ["email-a-group", NAME],
      });
      expect(changed.ok, JSON.stringify(changed)).toBe(true);
      const roles = (await read.listRoles(w.db)) as {
        name: string;
        permissions: string[];
      }[];
      const of = (name: string) =>
        [...roles.find((r) => r.name === name)!.permissions].sort();
      expect(of("Chat team")).toEqual([NAME]);
      expect(of("Helpers")).toEqual(["email-a-group", NAME]);
    }
  });

  it("Confirm someone with only Manage groups and positions doesn't have it, while someone whose role holds it does", async () => {
    const w = await world("everyone");
    const groups = await w.grantedOnly("manage-groups-and-positions");
    const chats = await w.grantedOnly(NAME);
    expect(await w.has(chats.id, NAME)).toBe(true);
    expect(await w.has(groups.id, NAME)).toBe(false);
  });
});

describe("while private messages are off for everyone", () => {
  it("Confirm the permission is hidden while the messages switch is off, and not while it's on for some people or everyone", async () => {
    const { hiddenPermissions } = await load("server/permissions/offered.ts");
    for (const [state, hidden] of [
      ["off", true],
      ["some", false],
      ["everyone", false],
    ] as const) {
      const w = await world(state);
      expect((await hiddenPermissions(w.db)).has(NAME), state).toBe(hidden);
      expect((await hiddenPermissions(w.db)).has("email-a-group"), state).toBe(
        false,
      );
    }
  });

  it("Confirm someone's list of permissions leaves it out only while messages are off, though they still have it", async () => {
    const { loadPermissionSources } = await load(
      "server/permissions/sources.ts",
    );
    for (const [state, listed] of [
      ["off", false],
      ["some", true],
      ["everyone", true],
    ] as const) {
      const w = await world(state);
      const admin = await w.admin();
      const holder = await w.grantedOnly(NAME, "email-a-group");
      for (const person of [admin, holder]) {
        const found = (await loadPermissionSources(w.db, person.id)) as {
          permissions: { permission: string }[];
        };
        const names = found.permissions.map((p) => p.permission);
        expect(names, state).toContain("email-a-group");
        expect(names.includes(NAME), state).toBe(listed);
        expect(await w.has(person.id, NAME), state).toBe(true);
      }
    }
  });

  /** A role's form, as markup. */
  async function roleForm(hidden: string[], permissions: string[]) {
    const { RoleForm } = await load(
      "app/(app)/(shell)/permissions/role-form.tsx",
    );
    return renderToStaticMarkup(
      createElement(RoleForm, {
        hidden,
        role: {
          id: "role-1",
          name: "Helpers",
          permissions,
          grantCount: 0,
          covers: 0,
        },
      }),
    );
  }
  const words = (html: string) => html.replace(/<[^>]*>/g, "\n");

  it("Confirm the role form offers it under Telling people things, and not while it's hidden", async () => {
    const section = async (hidden: string[]) =>
      words(
        (await roleForm(hidden, []))
          .split("<section")
          .find((part) => part.includes(`>${HEADING}<`))!,
      );
    const shown = await section([]);
    expect(shown).toContain(LABEL);
    expect(shown.indexOf(LABEL)).toBeGreaterThan(
      shown.indexOf("Email a group"),
    );

    const hidden = await section([NAME]);
    expect(hidden).toContain("Email a group");
    expect(hidden).not.toContain(LABEL);
  });

  it("Confirm the role form's count leaves out a hidden permission, and saving the role keeps it", async () => {
    const count = async (hidden: string[]) =>
      words(await roleForm(hidden, ["email-a-group", NAME])).match(
        /(\d+) chosen/,
      )?.[1];
    expect(await count([])).toBe("2");
    expect(await count([NAME])).toBe("1");

    expect(page.submit, "the form can be submitted").not.toBeNull();
    page.submit!({ preventDefault: () => {} });
    await vi.waitFor(() => expect(page.saved).toHaveLength(1));
    const saved = page.saved[0] as { permissions: string[] };
    expect([...saved.permissions].sort()).toEqual(["email-a-group", NAME]);
  });

  it("Confirm a position's Add an override doesn't offer it while it's hidden", async () => {
    const { PositionPermissions } = await load(
      "app/(app)/(shell)/groups/[id]/positions/[positionId]/position-permissions.tsx",
    );
    const offered = (hidden: string[]) =>
      [
        ...renderToStaticMarkup(
          createElement(PositionPermissions, {
            hidden,
            positionId: "position-1",
            positionName: "Historian",
            holderCount: 1,
            roles: [],
            overrides: [],
            givenBy: {},
            editable: true,
            linkRoles: true,
          }),
        ).matchAll(/<option[^>]*>([^<]*)<\/option>/g),
      ].map((m) => m[1]);
    expect(offered([])).toContain(LABEL);
    expect(offered([NAME])).toContain("Email a group");
    expect(offered([NAME])).not.toContain(LABEL);
  });
});
