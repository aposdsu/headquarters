// Saving something new when the first try's answer was lost: the form sends the
// same id again, HQ keeps what the first try sent, and says so when the second
// held something else. Vitest + PGlite, and a real Postgres for two sends at
// once. The toast is in tasks.spec.ts and announcements.spec.ts.
//
// The interface these tests build to: an action that makes something new
// answers { ok: true, data, keptFirst?: true }.
//
// New announcement compares what was sent itself (announcements.test.ts and
// announcements.spec.ts).
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import path from "node:path";
import { PostHog } from "posthog-node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";

type Spec = { name: string; input: unknown };

// Every action as it was defined, so one added later is found here.
const defined = vi.hoisted(() => [] as { name: string; input: unknown }[]);
vi.mock("../../server/actions/define.ts", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("../../server/actions/define.ts")>();
  return {
    ...real,
    defineAction: (spec: Parameters<typeof real.defineAction>[0]) => {
      defined.push(spec);
      return real.defineAction(spec);
    },
  };
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

async function load(specifier: string): Promise<Any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const PINNED = new Date("2027-02-10T20:00:00Z");

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  vi.unstubAllEnvs();
  (await load("@root/server/clock.ts")).unpinClock();
  while (closers.length) await closers.pop()!();
});

/** An admin, a member, the current term, and every feature on. */
async function world(opened?: { db: Any; close: () => Promise<void> }) {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const t =
    opened ?? (await (await load("@root/tests/support/db.ts")).createTestDb());
  closers.push(t.close);
  const db = t.db;
  const s = await load("@root/server/db/schema.ts");
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const insert = async (table: unknown, values: Any) =>
    (await db.insert(table).values(values).returning())[0];
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const type = await insert(s.accountTypes, {
    name: "Active",
    pluralName: "Actives",
    sortOrder: 1,
  });
  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const admin = await member();
  await insert(s.admins, { memberId: admin.id });
  const other = await member();
  const actor = { memberId: admin.id as string };

  /** Runs an action as the admin, or as someone else. */
  const run = async (
    file: string,
    action: string,
    input: object,
    who = actor,
  ) => {
    const actions = await load(`@root/server/actions/${file}.ts`);
    return actions[action](db, who, input);
  };
  /** The same, for set-up: it has to work. */
  const make = async (file: string, action: string, input: object) => {
    const r = await run(file, action, input);
    expect(r.ok, `${action}: ${JSON.stringify(r)}`).toBe(true);
    return r.data;
  };
  const audit = async (): Promise<Any[]> => db.select().from(s.auditLog);
  /** Everything stored but the audit log, to show a second try changed none of it. */
  const stored = async () => {
    const tables = await db.execute(
      `select tablename from pg_tables where schemaname = 'public'
       and tablename <> 'audit_log' order by tablename`,
    );
    const all: Record<string, string[]> = {};
    for (const { tablename } of tables.rows) {
      const rows = await db.execute(
        `select to_jsonb(t)::text as row from "${tablename}" t order by 1`,
      );
      all[tablename] = rows.rows.map((r: Any) => r.row);
    }
    return all;
  };
  return {
    db,
    s,
    insert,
    term,
    type,
    member,
    admin,
    other,
    actor,
    run,
    make,
    audit,
    stored,
  };
}
type World = Awaited<ReturnType<typeof world>>;

type Case = {
  file: string;
  action: string;
  /** What the first try sends, after making what it needs. */
  first: (w: World) => Promise<Record<string, unknown>>;
  /** What was changed before the second. */
  change: Record<string, unknown>;
};

const id = () => ({ id: randomUUID() });
// Two account types an import can match a kind to, under ids a change can name.
const MATCHED = randomUUID();
const MATCHED_INSTEAD = randomUUID();
const group = async (w: World) =>
  (await w.make("groups", "createGroup", { ...id(), name: "Service" })).id;
const calendarId = async (w: World) =>
  (await w.make("calendars", "createCalendar", { ...id(), name: "Socials" }))
    .id;
const eventInput = async (w: World) => ({
  ...id(),
  title: "Car wash",
  calendarId: await calendarId(w),
  starts: "2027-03-01T18:00",
  ends: "2027-03-01T19:00",
  // Every event has a main requirement.
  attendCredit: [
    {
      requirementId: (
        await w.make("requirements", "createRequirement", {
          ...id(),
          name: "Service hours",
          kind: "hours",
        })
      ).id,
      credit: "2h",
    },
  ],
});

/** Every action that makes something new from an id its form sends. */
const CASES: Record<string, Case> = {
  "account-types.create": {
    file: "account-types",
    action: "createAccountType",
    first: async () => ({ ...id(), name: "Alumni", pluralName: "Alumni" }),
    change: { name: "Alum" },
  },
  "blog.add-comment": {
    file: "blog",
    action: "addBlogComment",
    first: async (w) => {
      const post = await w.insert(w.s.blogPosts, {
        authorMemberId: w.admin.id,
        title: "Rush week",
        slug: "rush-week",
        body: "Words.",
        state: "published",
        publishedAt: PINNED,
      });
      return { ...id(), postId: post.id, text: "Nice one" };
    },
    change: { text: "Nice one, all" },
  },
  "budgets.create": {
    file: "budgets",
    action: "createBudget",
    first: async (w) => ({
      ...id(),
      termId: w.term.id,
      groupId: await group(w),
      name: "Supplies",
      cents: 5000,
    }),
    change: { cents: 6000 },
  },
  "calendars.create": {
    file: "calendars",
    action: "createCalendar",
    first: async () => ({ ...id(), name: "Socials" }),
    change: { name: "Parties" },
  },
  "calendars.subscribe": {
    file: "calendars",
    action: "subscribeCalendar",
    first: async () => ({
      ...id(),
      googleId: "gamma@group.calendar.google.com",
      name: "Gamma",
      color: "green",
    }),
    change: { name: "Gamma chapter" },
  },
  "credit.add": {
    file: "credit",
    action: "addCredit",
    first: async (w) => {
      const requirement = await w.make("requirements", "createRequirement", {
        ...id(),
        name: "Service hours",
        kind: "hours",
      });
      return {
        ...id(),
        requirementId: requirement.id,
        memberId: w.other.id,
        amount: "2",
        note: "Food bank",
      };
    },
    change: { amount: "3" },
  },
  "dues.record-payment": {
    file: "dues",
    action: "recordPayment",
    first: async (w) => {
      const fee = await w.make("dues", "addFee", {
        ...id(),
        name: "Shirt",
        amount: "20",
        memberIds: [w.other.id],
      });
      return {
        ...id(),
        memberId: w.other.id,
        charge: { kind: "fee", feeId: fee.id },
        amount: "5",
        paidOn: "2027-02-09",
      };
    },
    change: { amount: "6" },
  },
  "dues.add-fee": {
    file: "dues",
    action: "addFee",
    first: async (w) => ({
      ...id(),
      name: "Shirt",
      amount: "20",
      memberIds: [w.other.id],
    }),
    change: { amount: "25" },
  },
  "events.create": {
    file: "events",
    action: "createEvent",
    first: eventInput,
    change: { title: "Bake sale" },
  },
  "events.add-guest": {
    file: "guests",
    action: "addGuest",
    first: async (w) => {
      const event = await eventInput(w);
      await w.make("events", "createEvent", event);
      return {
        ...id(),
        eventId: event.id,
        name: "Gale Guest",
        email: "gale@example.test",
      };
    },
    change: { name: "Gail Guest" },
  },
  "families.create": {
    file: "family-tree",
    action: "createFamily",
    first: async () => ({
      idempotencyKey: randomUUID(),
      name: "Owls",
      lineIds: [],
    }),
    change: { name: "Hawks" },
  },
  "groups.create": {
    file: "groups",
    action: "createGroup",
    first: async () => ({ ...id(), name: "Service" }),
    change: { name: "Outreach" },
  },
  "groups.create-position": {
    file: "groups",
    action: "createPosition",
    first: async (w) => ({ ...id(), groupId: await group(w), name: "Chair" }),
    change: { name: "Co-chair" },
  },
  "invitations.invite": {
    file: "invitations",
    action: "inviteMember",
    first: async (w) => ({
      ...id(),
      firstName: "Robin",
      lastName: "Reed",
      email: "robin@example.test",
      accountTypeId: w.type.id,
    }),
    change: { firstName: "Robyn" },
  },
  "members.add": {
    file: "members",
    action: "addMember",
    first: async (w) => ({
      ...id(),
      firstName: "Robin",
      lastName: "Reed",
      email: "robin@example.test",
      accountTypeId: w.type.id,
    }),
    change: { firstName: "Robyn" },
  },
  "members.add-note": {
    file: "timeline",
    action: "addTimelineNote",
    first: async (w) => ({
      ...id(),
      memberId: w.other.id,
      date: "2027-02-01",
      note: "Led the drive",
    }),
    change: { note: "Led both drives" },
  },
  "menu.add-link": {
    file: "menu",
    action: "addMenuLink",
    first: async () => ({
      ...id(),
      name: "Handbook",
      url: "https://example.org/handbook",
    }),
    change: { url: "https://example.org/handbook-2" },
  },
  "profile-fields.add": {
    file: "profile-fields",
    action: "addProfileField",
    first: async () => ({
      ...id(),
      name: "Shirt size",
      kind: "short-text",
      visibility: "everyone",
      whoDecides: "chapter",
      whoEdits: "member-and-officers",
      askDuringOnboarding: false,
    }),
    change: { name: "Sweater size" },
  },
  "requirements.create": {
    file: "requirements",
    action: "createRequirement",
    first: async () => ({ ...id(), name: "Service hours", kind: "hours" }),
    change: { name: "Volunteer hours" },
  },
  "roles.create": {
    file: "roles",
    action: "createRole",
    first: async () => ({
      ...id(),
      name: "Scribe",
      permissions: ["manage-the-roster"],
    }),
    change: { name: "Secretary" },
  },
  "shared-files.create-folder": {
    file: "shared-files",
    action: "createSharedFolder",
    first: async () => ({ ...id(), name: "Minutes" }),
    change: { name: "Agendas" },
  },
  "store.create-item": {
    file: "store",
    action: "createStoreItem",
    first: async () => ({
      ...id(),
      name: "Hoodie",
      sizes: [{ size: "M", price: "30" }],
    }),
    change: { sizes: [{ size: "M", price: "35" }] },
  },
  "store.place-order": {
    file: "store",
    action: "placeOrder",
    first: async (w) => {
      const item = await w.make("store", "createStoreItem", {
        ...id(),
        name: "Hoodie",
        sizes: [{ size: "M", price: "30" }],
      });
      return { ...id(), itemId: item.id, size: "M", quantity: 1 };
    },
    change: { quantity: 2 },
  },
  "tasks.create": {
    file: "tasks",
    action: "createTask",
    first: async (w) => ({
      ...id(),
      title: "Sign the waiver",
      termId: w.term.id,
      dueOn: "2027-03-01",
      audience: { memberIds: [w.other.id] },
    }),
    change: { dueOn: "2027-03-08" },
  },
  "events.cancel": {
    file: "events",
    action: "cancelEvent",
    first: async (w) => ({
      id: (await w.make("events", "createEvent", await eventInput(w))).id,
      message: "Rain is coming.",
    }),
    change: { message: "Moved to Friday." },
  },
  "invitations.import": {
    file: "import-people",
    action: "importPeople",
    first: async (w) => {
      await w.insert(w.s.accountTypes, { id: MATCHED, name: "Pledge" });
      await w.insert(w.s.accountTypes, { id: MATCHED_INSTEAD, name: "Alumni" });
      return {
        ...id(),
        rows: [
          {
            ...id(),
            name: "",
            email: "",
            apoonline: {
              "APOonline ID": "ao-1001",
              "First Name": "Ana",
              "Last Name": "Import",
              "Login Email": "ana@example.test",
              "Account Type": "Associate",
            },
          },
        ],
        kinds: { Associate: MATCHED },
      };
    },
    change: { kinds: { Associate: MATCHED_INSTEAD } },
  },
};

/** Ones whose set-up is in another file, which checks them there. */
const CHECKED_ELSEWHERE = [
  "bugs.report", // bug-reports.test.ts
  "shared-files.add", // shared-files.test.ts
  "shared-files.finish-upload", // shared-files-upload.test.ts
];

/**
 * Take an id, but don't make something new from it in the way above. An action
 * that does is never listed here: it gets a case.
 */
const NOT_NEW_FROM_THE_ID = [
  // Compare what was sent themselves.
  "announcements.post",
  "group-email.send",
  // The id is of something that's already there, and what's sent is saved.
  "account-types.edit",
  "announcements.update",
  "events.save-sign-up-note",
  "events.sign-up", // the event's id: signing up again saves a note that came with it
  "events.submit-attendance",
  "events.update",
  "ledger.edit-entry",
  "members.save-filter",
  "menu.edit-link",
  "profile-fields.edit",
  "reports.save",
  "requirements.set-targets",
  "requirements.update",
  "tasks.update",
  // The first of these may make the post, and each later one saves its own
  // words over it, or keeps them as a version and says so.
  "blog.publish",
  "blog.save-draft",
  "blog.submit",
  // The id is the batch's. It changes members who are already there, to what
  // this send holds.
  "members.update-from-list",
  // The id is the draft's. Saving it again replaces the draft with what was
  // sent, and discarding one that's gone is refused.
  "event-drafts.save",
  "event-drafts.discard",
  // The id is of something that's already there, and there's nothing typed
  // that a second try could change: it moves, removes, ticks or sends on.
  "account-types.delete",
  "account-types.move",
  "announcements.delete",
  "announcements.pin",
  "announcements.post-now",
  "calendars.delete",
  "credit.delete",
  "events.cancel-sign-up",
  "events.delete",
  "events.remove-file",
  "events.volunteer-to-chair",
  "google-calendar.add-event",
  "ledger.delete-entry",
  "menu.move-link",
  "menu.remove-link",
  "notifications.act",
  "notifications.open",
  "profile-fields.delete",
  "profile-fields.move",
  "requirements.delete",
  "store.cancel-order",
  "tasks.delete",
  "tasks.mark-done",
  "tasks.mark-not-done",
];

/**
 * Make something new, and don't yet say when a second try differed. Each comes
 * off this list when it gets a case.
 */
const DOESNT_SAY_YET = [
  "messages.report", // a changed reason or note is dropped, and the report there is stays
  "chapter-chats.create", // a changed name or audience is dropped, and the first chat stands
  "messages.start-chat", // a changed group name is dropped, and the first chat opens
];

/** The names of the fields an action takes. */
function fieldsOf(schema: Any): string[] {
  const def = schema?._zod?.def;
  if (!def) return [];
  if (def.type === "object") return Object.keys(def.shape);
  if (def.type === "pipe") return [...fieldsOf(def.in), ...fieldsOf(def.out)];
  if (def.type === "union") return def.options.flatMap(fieldsOf);
  return fieldsOf(def.innerType ?? def.schema);
}

describe("A second try at saving something new", () => {
  it("Confirm every action that takes an id for something new is checked for a second try", async () => {
    const dir = path.join(import.meta.dirname, "../../server/actions");
    for (const file of readdirSync(dir)) {
      if (file.endsWith(".ts")) await load(`@root/server/actions/${file}`);
    }
    const takesAnId = (defined as Spec[])
      .filter((a) =>
        fieldsOf(a.input).some((f) =>
          ["id", "idempotencyKey", "key", "driveFileId"].includes(f),
        ),
      )
      .map((a) => a.name);
    expect(
      DOESNT_SAY_YET.filter((name) => name in CASES),
      "has a case now, so take it off DOESNT_SAY_YET",
    ).toEqual([]);
    expect(takesAnId.sort()).toEqual(
      [
        ...Object.keys(CASES),
        ...CHECKED_ELSEWHERE,
        ...NOT_NEW_FROM_THE_ID,
        ...DOESNT_SAY_YET,
      ].sort(),
    );
  });

  it.each(Object.keys(CASES))(
    "Confirm %s sent twice makes one, logged once, and says the first was kept only when the second had something else in it",
    async (name) => {
      const w = await world();
      const c = CASES[name]!;
      const input = await c.first(w);
      const logged = async () =>
        (await w.audit()).filter((r) => r.action === name).length;
      const before = await logged();

      const first = await w.run(c.file, c.action, input);
      expect(first.ok, JSON.stringify(first)).toBe(true);
      expect(first).not.toHaveProperty("keptFirst");
      expect(await logged()).toBe(before + 1);
      const saved = await w.stored();

      const same = await w.run(c.file, c.action, input);
      expect(same.ok, JSON.stringify(same)).toBe(true);
      expect(same).not.toHaveProperty("keptFirst");

      const changed = await w.run(c.file, c.action, { ...input, ...c.change });
      expect(changed).toMatchObject({ ok: true, keptFirst: true });

      expect(await w.stored()).toEqual(saved);
      expect(await logged()).toBe(before + 1);
    },
  );

  it("Confirm something saved before HQ kept what was sent is answered as before, with no word about the first try", async () => {
    const w = await world();
    const made = { ...id(), name: "Service" };
    await w.make("groups", "createGroup", made);
    const person = {
      ...id(),
      firstName: "Robin",
      lastName: "Reed",
      email: "robin@example.test",
      accountTypeId: w.type.id,
    };
    await w.make("members", "addMember", person);
    await w.db.update(w.s.auditLog).set({ requestId: null, requestHash: null });
    const logged = (await w.audit()).length;

    const group = await w.run("groups", "createGroup", {
      ...made,
      name: "Outreach",
    });
    expect(group.ok, JSON.stringify(group)).toBe(true);
    expect(group).not.toHaveProperty("keptFirst");
    const email = await w.run("members", "addMember", {
      ...person,
      email: "robyn@example.test",
    });
    expect(email.ok, JSON.stringify(email)).toBe(true);
    expect(email).not.toHaveProperty("keptFirst");
    // With nothing to tell it from another member's id, a new name still is one.
    expect(
      await w.run("members", "addMember", { ...person, firstName: "Robyn" }),
    ).toMatchObject({
      ok: false,
      fieldErrors: {
        id: ["This form was already used. Reload the page and try again."],
      },
    });
    expect((await w.audit()).length).toBe(logged);
  });

  it("Confirm hand credit that was added and then deleted is added again when the same form sends it again", async () => {
    const w = await world();
    const input = await CASES["credit.add"]!.first(w);
    const added = await w.make("credit", "addCredit", input);
    await w.make("credit", "deleteCredit", { id: added.id });

    const again = await w.run("credit", "addCredit", input);
    expect(again.ok, JSON.stringify(again)).toBe(true);
    expect(again).not.toHaveProperty("keptFirst");
    const rows = await w.db.execute("select count(*)::int as n from credits");
    expect(rows.rows[0].n).toBe(1);
    expect(
      (await w.audit()).filter((r) => r.action === "credit.add"),
    ).toHaveLength(2);
  });

  it.each([
    ["members.add", "addMember", "members"],
    ["invitations.invite", "inviteMember", "invitations"],
  ])(
    "Confirm %s still refuses an id that belongs to someone this member didn't add with it",
    async (name, action, file) => {
      const w = await world();
      const input = await CASES[name]!.first(w);
      await w.make(file, action, input);
      const second = await w.member();
      await w.insert(w.s.admins, { memberId: second.id });
      const refused = {
        ok: false,
        error: "invalid-input",
        fieldErrors: {
          id: ["This form was already used. Reload the page and try again."],
        },
      };

      // Another officer sending the same id with another name.
      expect(
        await w.run(
          file,
          action,
          { ...input, firstName: "Casey" },
          { memberId: second.id },
        ),
      ).toMatchObject(refused);
      // The id of a member nobody added from a form.
      expect(
        await w.run(file, action, {
          ...input,
          id: w.other.id,
          email: "casey@example.test",
        }),
      ).toMatchObject(refused);
    },
  );
});

describe("What's kept of the first try", () => {
  const person = {
    firstName: "Persimmon",
    lastName: "Quillfeather",
    email: "persimmon.quillfeather@example.test",
  };
  const add = async (w: World) => {
    const input = { ...id(), ...person, accountTypeId: w.type.id };
    await w.make("members", "addMember", input);
    const [entry] = (await w.audit()).filter((r) => r.action === "members.add");
    return { input, entry };
  };

  it("Confirm it holds nothing that was sent, and the audit log page is given neither the id nor the hash", async () => {
    const w = await world();
    const { input, entry } = await add(w);
    const hash = entry.requestHash as string;
    expect(entry.requestId).toBe(input.id);
    expect(hash).toBeTruthy();
    for (const value of Object.values(input)) {
      expect(hash.toLowerCase()).not.toContain(value.toLowerCase());
    }

    const { listAuditLog } = await load("@root/server/audit-log.ts");
    const page = await listAuditLog(w.db, w.actor);
    expect(page.ok, JSON.stringify(page)).toBe(true);
    const shown = JSON.stringify(page.data);
    expect(shown).toContain(entry.id);
    expect(shown).not.toMatch(/request_?(id|hash)/i);
    expect(shown).not.toContain(hash);
  });

  it("Confirm it's keyed with the server's secret, so the same send hashes differently under another", async () => {
    const hashWith = async (secret: string) => {
      vi.stubEnv("BETTER_AUTH_SECRET", secret);
      const w = await world();
      const made = { id: "0f1e2d3c-4b5a-4968-8776-655443322110", name: "A" };
      await w.make("groups", "createGroup", made);
      return (await w.audit()).find((r) => r.action === "groups.create")
        .requestHash;
    };
    expect(await hashWith("one-secret")).not.toBe(
      await hashWith("another-secret"),
    );
  });

  it("Confirm the report of an audit entry that couldn't be saved carries neither the id nor the hash", async () => {
    const w = await world();
    const { input, entry } = await add(w);
    // Makes the next entry that keeps a hash one the database turns down.
    await w.db.execute(
      "alter table audit_log add constraint refuse_all check (request_hash is null) not valid",
    );
    const failed = await w
      .run("members", "addMember", {
        ...input,
        id: randomUUID(),
        email: "another.quill@example.test",
      })
      .then(
        () => null,
        (error: unknown) => error as Error,
      );
    expect(failed, "the insert failed").not.toBeNull();

    const sent: unknown[] = [];
    const { withoutQueryValues } = await load("@root/server/errors.ts");
    const client = new PostHog("phc_test", {
      host: "https://posthog.example.test",
      flushAt: 1,
      flushInterval: 0,
      beforeSend: (event) => {
        sent.push(withoutQueryValues(event));
        return null;
      },
    });
    client.captureException(failed);
    await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0));
    await client.shutdown();
    const report = JSON.stringify(sent);
    expect(report).toContain("audit_log");
    for (const value of [
      entry.requestHash,
      person.firstName,
      "another.quill@example.test",
    ]) {
      expect(report).not.toContain(value);
    }
    expect(report).not.toMatch(/[0-9a-f]{64}/);
  });
});

describeOnPostgres("Two sends at the same moment", () => {
  it.each([
    ["the same", "Socials"],
    ["changed", "Parties"],
  ])(
    "Confirm two sends of one form at once, the second %s, make one calendar and both are answered",
    async (_how, secondName) => {
      const pg = await createPostgresDb();
      const w = await world(pg);
      const made = id();
      const send = (name: string) =>
        w.run("calendars", "createCalendar", { ...made, name }).then(
          (r: Any) => r,
          (error: Error) => ({ ok: false, threw: error.message }),
        );
      // Holds both before either has saved anything, so they overlap.
      const release = await pg.hold({
        text: "lock table calendars in exclusive mode",
      });
      const one = send("Socials");
      const two = send(secondName);
      await pg.heldUp(2);
      await release();
      const answers = await Promise.all([one, two]);

      expect(answers).toMatchObject([{ ok: true }, { ok: true }]);
      expect(answers.filter((a) => a.keptFirst)).toHaveLength(
        secondName === "Socials" ? 0 : 1,
      );
      expect(await w.db.select().from(w.s.calendars)).toHaveLength(1);
      expect(
        (await w.audit()).filter((r) => r.action === "calendars.create"),
      ).toHaveLength(1);
    },
  );
});
