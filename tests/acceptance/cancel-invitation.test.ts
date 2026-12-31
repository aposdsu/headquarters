/* eslint-disable @typescript-eslint/no-explicit-any */
// Cancelling an invitation sent by mistake, server side: what is deleted, what
// refuses it, who may, and the two races. The screens are in
// cancel-invitation.spec.ts and cancel-invitation.alone.spec.ts.
//
// The interface these tests build to:
//   server/actions/invitations.ts
//     cancelInvitation  "invitations.cancel"; { invitationId }; permission
//                       "invite-and-import-members"; feature "invitations".
//                       ok: the member row and the invitation are gone, with
//                       one audit entry. Accepted: invalid-input. A record that
//                       holds anything else: invalid-input, nothing changed.
//                       Gone already: not-found.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";
import { accountSetting } from "../support/google-accounts.ts";
import { acceptInvitation as giveAccount } from "./accept-invitation.ts";
import { createFakeGoogle } from "./fake-google.ts";
import { createFakeR2 } from "./support/fake-r2.ts";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const PINNED = new Date("2027-02-10T20:00:00Z");
const PERMISSION = "invite-and-import-members";
const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const ENV_KEYS = [
  "APP_SWITCHES",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "GOOGLE_SENDING_ACCOUNT",
  "GOOGLE_INTERNAL_CLIENT_ID",
  "GOOGLE_INTERNAL_CLIENT_SECRET",
  "VERCEL_ENV",
] as const;

const EMAIL = "liam.patel@example.test";
const NAME = "Liam Patel";
/** For an officer who can't remove members. */
const ASK_AN_ADMIN = `${NAME} has other records in the app. Ask an admin to remove Liam from the chapter.`;
/** For an officer who can. */
const REMOVE_THEM = `${NAME} has other records in the app. Use Remove from chapter in the Members tab instead.`;

let savedEnv: Record<string, string | undefined> = {};
const open: { close: () => Promise<void> }[] = [];

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  delete process.env.APP_SWITCHES;
  delete process.env.VERCEL_ENV;
  process.env.BETTER_AUTH_SECRET = "acceptance-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = "https://hq.example.test";
  process.env.GOOGLE_INTERNAL_CLIENT_ID = "internal-client-id";
  process.env.GOOGLE_INTERNAL_CLIENT_SECRET = "internal-client-secret";
});

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  (await load("@root/server/clock.ts")).unpinClock();
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  while (open.length) await open.pop()!.close();
});

/** Officers, a term and a status, in whichever database is given. */
async function world(t: { db: any }) {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
  const s = await load("@root/server/db/schema.ts");
  const actions = await load("@root/server/actions/invitations.ts");
  const lib = await load("@root/server/invitations.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const handlers = (await load("@root/server/jobs/handlers.ts")).handlers;
  const db = t.db;

  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as any;

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const pnm = await insert(s.accountTypes, { name: "Potential New Member" });
  const member = (firstName: string, lastName: string) =>
    insert(s.members, {
      firstName,
      lastName,
      email: `${firstName}.${lastName}@example.test`.toLowerCase(),
    });
  const admin = await member("Ad", "Min");
  await insert(s.admins, { memberId: admin.id });
  const inviter = await member("Priya", "Raman");
  const role = await insert(s.roles, { name: "Inviter" });
  await insert(s.rolePermissions, { roleId: role.id, permission: PERMISSION });
  await insert(s.grants, {
    roleId: role.id,
    termId: term.id,
    memberId: inviter.id,
  });
  const plain = await member("Plain", "Member");

  Object.assign(
    process.env,
    accountSetting("sending", "notify@example.test", "1//0g-refresh-token"),
  );
  const google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "msg-1", threadId: "t-1" } });
  vi.stubGlobal("fetch", google.fetch);

  const as = (m: { id: string }) => ({ memberId: m.id });
  const rows = async (table: any) => (await db.select().from(table)) as any[];
  const memberById = async (id: string) =>
    (await rows(s.members)).find((m) => m.id === id);
  const invitationOf = async (memberId: string) =>
    (await rows(s.invitations)).find((i) => i.memberId === memberId);
  const invite = async (accountTypeId = pnm.id, who = inviter) => {
    const id = randomUUID();
    const made = await actions.inviteMember(db, as(who), {
      id,
      firstName: "Liam",
      lastName: "Patel",
      email: EMAIL,
      accountTypeId,
    });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    return { memberId: id, invitationId: (await invitationOf(id)).id };
  };
  const cancel = (invitationId: string, who: { id: string } = inviter) =>
    actions.cancelInvitation(db, as(who), { invitationId });
  const deliver = () => outbox.processOutbox(db, handlers);
  const sent = () => google.calls.filter((c: any) => c.url === SEND);
  /** Every link token any queued invitation email holds or held. */
  const tokens = async (): Promise<string[]> =>
    (await rows(s.outbox)).flatMap((o) =>
      o.payload?.token
        ? [o.payload.token]
        : (o.payload?.invitations ?? []).map((i: any) => i.token),
    );

  return {
    db,
    s,
    clock,
    actions,
    lib,
    insert,
    rows,
    term,
    pnm,
    admin,
    inviter,
    plain,
    as,
    member,
    memberById,
    invitationOf,
    invite,
    cancel,
    deliver,
    sent,
    tokens,
  };
}

type World = Awaited<ReturnType<typeof world>>;

async function pglite() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const t = await createTestDb();
  open.push(t);
  return { t, w: await world(t) };
}

async function expectGone(w: World, memberId: string) {
  expect(await w.memberById(memberId), "the member record").toBeUndefined();
  expect(await w.invitationOf(memberId), "the invitation").toBeUndefined();
}

describe("Cancelling an invitation", () => {
  it("Confirm cancelling an invitation deletes the record, its link reads expired, its queued email sends nothing, the audit log keeps it and the address can be invited again", async () => {
    const { w } = await pglite();
    const { memberId, invitationId } = await w.invite();
    const [token] = await w.tokens();
    expect((await w.lib.readInvitationLink(w.db, token)).state).toBe("open");

    const result = await w.cancel(invitationId);
    expect(result.ok, JSON.stringify(result)).toBe(true);

    await expectGone(w, memberId);
    expect(await w.lib.readInvitationLink(w.db, token)).toEqual({
      state: "expired",
    });
    const { acceptInvitation } = await load(
      "@root/server/actions/onboarding.ts",
    );
    expect(
      await acceptInvitation(
        w.db,
        { memberId },
        { token, password: "a-long-made-up-password" },
      ),
    ).toMatchObject({ ok: false, error: "not-found" });

    expect(await w.deliver()).toMatchObject({ failed: 0 });
    expect(w.sent()).toHaveLength(0);

    const audit = (await w.rows(w.s.auditLog)).filter(
      (a) => a.action === "invitations.cancel",
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorMemberId: w.inviter.id,
      summary: "Cancelled an invitation",
      recordType: "member",
      recordId: memberId,
      recordName: NAME,
      verb: "deleted",
      field: "Invitation",
      before: null,
      after: null,
      withheld: false,
    });
    expect(await w.cancel(invitationId)).toMatchObject({
      ok: false,
      error: "not-found",
    });
    await w.invite();
  });

  it("Confirm someone imported with an email or without one can be cancelled, imported answers included", async () => {
    const { w } = await pglite();
    const { importPeople } = await load(
      "@root/server/actions/import-people.ts",
    );
    const headers = [
      "APOonline ID",
      "First Name",
      "Middle Name",
      "Last Name",
      "Preferred First Name",
      "Suffix",
      "Maiden Name",
      "National ID Number",
      "Chapter ID Number",
      "Login Email",
      "Contact Email",
      "Phone Number",
      "Birthday",
      "Potential New Member Class",
      "Graduation Class",
      "Home Address Line 1",
      "Home Address Line 2",
      "Home Address City",
      "Home Address State",
      "Home Address Zip Code",
      "Home Address Country",
      "Campus Address Line 1",
      "Campus Address Line 2",
      "Campus Address City",
      "Campus Address State",
      "Campus Address Zip Code",
      "Campus Address Country",
      "Date Registered",
      "Date Last Logged In",
      "Account Type",
      "Nickname",
    ];
    const person = (first: string, email: string) => ({
      id: randomUUID(),
      name: "",
      email: "",
      apoonline: {
        ...Object.fromEntries(headers.map((h) => [h, ""])),
        "APOonline ID": `ao-${first}`,
        "First Name": first,
        "Last Name": "Imported",
        "Login Email": email,
        "Account Type": "Active",
        "Phone Number": "619-555-0142",
        Nickname: "Quill",
        Suffix: "Jr.",
      },
    });
    const people = [person("Ana", "ana@example.test"), person("Ben", "")];
    const imported = await importPeople(w.db, w.as(w.inviter), {
      id: randomUUID(),
      rows: people,
      kinds: { Active: w.pnm.id },
    });
    expect(imported).toMatchObject({ ok: true, data: { imported: 2 } });
    for (const p of people) {
      expect(
        (await w.rows(w.s.profileAnswers)).filter((a) => a.memberId === p.id),
        "imported answers are there to begin with",
      ).not.toHaveLength(0);
      const result = await w.cancel((await w.invitationOf(p.id)).id);
      expect(result.ok, JSON.stringify(result)).toBe(true);
      await expectGone(w, p.id);
    }
    expect(await w.rows(w.s.profileAnswers)).toHaveLength(0);
    expect(await w.deliver()).toMatchObject({ failed: 0 });
    expect(w.sent()).toHaveLength(0);
  });
});

type Person = { memberId: string; invitationId: string };

/** Everything that must still be there after a refusal. */
async function kept(w: World, tables: any[]) {
  const all = [w.s.members, w.s.invitations, w.s.auditLog, ...tables];
  return Promise.all(
    all.map(async (table) =>
      (await w.rows(table)).map((r) => JSON.stringify(r)).sort(),
    ),
  );
}

async function expectRefused(
  w: World,
  who: Person,
  tables: any[] = [],
  message = ASK_AN_ADMIN,
) {
  const before = await kept(w, tables);
  const result = await w.cancel(who.invitationId);
  expect(result, JSON.stringify(result)).toMatchObject({
    ok: false,
    error: "invalid-input",
  });
  expect(Object.values(result.fieldErrors).flat()).toEqual([message]);
  expect(await kept(w, tables)).toEqual(before);
}

async function storedFile(w: World, values: Record<string, unknown>) {
  await w.insert(w.s.storedFiles, {
    key: `test/${randomUUID()}`,
    bucket: "private",
    kind: "task-upload",
    size: 10,
    contentType: "image/png",
    confirmedAt: PINNED,
    ...values,
  });
  return [w.s.storedFiles];
}

async function chat(w: World) {
  return w.insert(w.s.chats, { kind: "group", peopleKey: randomUUID() });
}

/** Gives the invited person one record, and returns the tables it is in. */
const RECORDS: [string, (w: World, id: string) => Promise<any[]>][] = [
  [
    "a fee",
    async (w, memberId) => {
      const fee = await w.insert(w.s.fees, {
        id: randomUUID(),
        termId: w.term.id,
        name: "Shirt",
      });
      await w.insert(w.s.memberFees, { feeId: fee.id, memberId, cents: 100 });
      return [w.s.memberFees];
    },
  ],
  [
    "a payment",
    async (w, memberId) => {
      await w.insert(w.s.duesTerms, {
        termId: w.term.id,
        dueOn: "2027-03-01",
      });
      await w.insert(w.s.duesPayments, {
        id: randomUUID(),
        memberId,
        cents: 100,
        paidOn: "2027-02-10",
        duesTermId: w.term.id,
      });
      return [w.s.duesPayments];
    },
  ],
  [
    "credit",
    async (w, memberId) => {
      const requirement = await w.insert(w.s.requirements, {
        name: "Service",
        color: "blue",
        kind: "count",
      });
      await w.insert(w.s.requirementTerms, {
        requirementId: requirement.id,
        termId: w.term.id,
      });
      await w.insert(w.s.credits, {
        requirementId: requirement.id,
        termId: w.term.id,
        memberId,
        amount: 1,
      });
      return [w.s.credits];
    },
  ],
  [
    "a sign-up",
    async (w, memberId) => {
      const event = await w.insert(w.s.events, {
        title: "Beach cleanup",
        startsAt: new Date("2027-03-01T18:00:00Z"),
        endsAt: new Date("2027-03-01T20:00:00Z"),
      });
      await w.insert(w.s.eventSignUps, { eventId: event.id, memberId });
      return [w.s.eventSignUps];
    },
  ],
  [
    "a position",
    async (w, memberId) => {
      const group = await w.insert(w.s.groups, { name: "Service Committee" });
      const position = await w.insert(w.s.positions, {
        groupId: group.id,
        name: "Helper",
      });
      await w.insert(w.s.positionHolders, {
        positionId: position.id,
        memberId,
        termId: w.term.id,
      });
      return [w.s.positionHolders];
    },
  ],
  [
    "a place in a chat",
    async (w, memberId) => {
      await w.insert(w.s.chatMembers, {
        chatId: (await chat(w)).id,
        memberId,
        seesFrom: PINNED,
      });
      return [w.s.chatMembers];
    },
  ],
  [
    "a chat message of theirs",
    async (w, memberId) => {
      await w.insert(w.s.messageReports, {
        kind: "message",
        chatId: (await chat(w)).id,
        messages: [{ id: randomUUID(), text: "Hello" }],
        reporterMemberId: w.plain.id,
        reportedMemberId: memberId,
        reason: "spam",
      });
      return [w.s.messageReports];
    },
  ],
  [
    "a file they uploaded",
    (w, memberId) =>
      storedFile(w, {
        uploadedBy: memberId,
        belongsToType: "task",
        belongsToId: randomUUID(),
      }),
  ],
  [
    "a file that only names them as what it belongs to",
    (w, memberId) =>
      storedFile(w, {
        uploadedBy: w.plain.id,
        belongsToType: "member",
        belongsToId: memberId,
      }),
  ],
  [
    "an account they signed in with",
    async (w, memberId) => {
      await giveAccount(w.db, { id: memberId });
      return [w.s.accounts];
    },
  ],
];

describe("A record that holds anything else", () => {
  it.each(RECORDS)(
    "Confirm cancelling is refused, and everything stays, for someone with %s",
    async (_what, give) => {
      const { w } = await pglite();
      const who = await w.invite();
      const tables = await give(w, who.memberId);
      await expectRefused(w, who, tables);
    },
  );

  it.each([
    ["at the same moment", 0],
    ["the next day", 24 * 60 * 60 * 1000],
  ])(
    "Confirm cancelling is refused for a member added by hand and invited by the member list %s",
    async (_when, later) => {
      const { w } = await pglite();
      const { addMember } = await load("@root/server/actions/members.ts");
      const { updateMembers } = await load(
        "@root/server/actions/member-update.ts",
      );
      const memberId = randomUUID();
      const added = await addMember(w.db, w.as(w.admin), {
        id: memberId,
        firstName: "Liam",
        lastName: "Patel",
        email: "",
        accountTypeId: w.pnm.id,
      });
      expect(added.ok, JSON.stringify(added)).toBe(true);
      w.clock.pinClock(new Date(PINNED.getTime() + later));
      const updated = await updateMembers(w.db, w.as(w.admin), {
        id: randomUUID(),
        columns: ["App ID", "Email"],
        rows: [[memberId, EMAIL]],
      });
      expect(updated).toMatchObject({ ok: true, data: { invitations: 1 } });
      const invitation = await w.invitationOf(memberId);
      // This officer may remove members too, so is sent to do it themselves.
      const role = (await w.rows(w.s.roles)).find((r) => r.name === "Inviter");
      await w.insert(w.s.rolePermissions, {
        roleId: role.id,
        permission: "remove-members",
      });
      await expectRefused(
        w,
        { memberId, invitationId: invitation.id },
        [],
        REMOVE_THEM,
      );
    },
  );

  it("Confirm an officer with the remove-members permission isn't sent to Remove from chapter while removing members is switched off", async () => {
    const { w } = await pglite();
    const who = await w.invite();
    await giveAccount(w.db, { id: who.memberId });
    const role = (await w.rows(w.s.roles)).find((r) => r.name === "Inviter");
    await w.insert(w.s.rolePermissions, {
      roleId: role.id,
      permission: "remove-members",
    });
    await w.insert(w.s.featureSwitches, {
      name: "remove-members",
      state: "off",
    });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    await expectRefused(
      w,
      who,
      [w.s.accounts],
      `${NAME} has other records in the app.`,
    );
  });

  it.each([
    [
      "a foreign key to members",
      "holder_id uuid not null references members(id) on delete cascade",
      "holder_id",
    ],
    ["a member_id and no foreign key", "member_id uuid not null", "member_id"],
  ])(
    "Confirm cancelling is refused for someone with a row in a table added later with %s",
    async (_what, column, columnName) => {
      const { t, w } = await pglite();
      const who = await w.invite();
      await t.client.exec(`create table added_later (${column})`);
      await t.client.query(
        `insert into added_later (${columnName}) values ($1)`,
        [who.memberId],
      );
      await expectRefused(w, who);
      const { rows } = await t.client.query("select * from added_later");
      expect(rows).toHaveLength(1);
    },
  );
});

describe("The app's own marks", () => {
  it("Confirm an announcement that reached them, a notice sent to them and a dues task ticked off by itself don't stop cancelling", async () => {
    const { w } = await pglite();
    const { keepDuesTask } = await load("@root/server/dues-tasks.ts");
    const { sendNotification } = await load(
      "@root/server/notifications/send.ts",
    );
    await w.insert(w.s.duesTerms, { termId: w.term.id, dueOn: "2027-03-01" });
    await w.insert(w.s.duesAmounts, {
      termId: w.term.id,
      accountTypeId: w.pnm.id,
      cents: 0,
    });
    await keepDuesTask(w.db, w.term, "2027-03-01");
    const who = await w.invite();
    const announcement = await w.insert(w.s.announcements, {
      postedBy: w.admin.id,
      text: "Welcome",
      audience: {},
      postedAt: PINNED,
    });
    await w.insert(w.s.announcementReached, {
      announcementId: announcement.id,
      memberId: who.memberId,
    });
    await sendNotification(w.db, {
      key: `test-notice:${who.memberId}`,
      memberId: who.memberId,
      category: "events",
      kind: "spot-opened",
      icon: "clock",
      text: [{ text: "A spot opened." }],
      href: null,
    });
    expect(
      (await w.rows(w.s.taskCompletions)).filter(
        (c) => c.memberId === who.memberId,
      ),
      "the dues task is ticked off to begin with",
    ).toHaveLength(1);

    const result = await w.cancel(who.invitationId);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    await expectGone(w, who.memberId);
  });

  it("Confirm being left out of a group email doesn't stop cancelling", async () => {
    const { w } = await pglite();
    const who = await w.invite();
    const email = await w.insert(w.s.groupEmails, {
      id: randomUUID(),
      subject: "Meeting",
      body: "<p>Tonight</p>",
      recipientCount: 1,
      skippedBounced: 1,
    });
    await w.insert(w.s.groupEmailSkipped, {
      groupEmailId: email.id,
      memberId: who.memberId,
      reason: "bounces",
    });

    const result = await w.cancel(who.invitationId);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    await expectGone(w, who.memberId);
  });
});

describe("Who may cancel", () => {
  it("Confirm a member without the permission is refused, and so is everyone while invitations are switched off", async () => {
    const { w } = await pglite();
    const who = await w.invite();
    const before = await kept(w, []);
    expect(await w.cancel(who.invitationId, w.plain)).toMatchObject({
      ok: false,
      error: "forbidden",
    });
    await w.insert(w.s.featureSwitches, { name: "invitations", state: "off" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const off = await w.cancel(who.invitationId);
    expect(off.ok).toBe(false);
    expect(["not-found", "forbidden"]).toContain(off.error);
    expect(await kept(w, [])).toEqual(before);
  });

  it("Confirm an officer who can't change permissions can't cancel someone whose status will let them, and an admin can", async () => {
    const { w } = await pglite();
    const officers = await w.insert(w.s.accountTypes, { name: "Officers" });
    const role = await w.insert(w.s.roles, { name: "Permission giver" });
    await w.insert(w.s.rolePermissions, {
      roleId: role.id,
      permission: "change-permissions",
    });
    await w.insert(w.s.grants, {
      roleId: role.id,
      termId: w.term.id,
      accountTypeId: officers.id,
    });
    const who = await w.invite(officers.id, w.admin);
    const before = await kept(w, []);

    const refused = await w.cancel(who.invitationId);
    expect(refused.ok).toBe(false);
    expect(["forbidden", "invalid-input"]).toContain(refused.error);
    expect(await kept(w, [])).toEqual(before);

    expect((await w.cancel(who.invitationId, w.admin)).ok).toBe(true);
    await expectGone(w, who.memberId);
  });

  it("Confirm only someone who can change permissions can cancel the invitation of someone a system admin invited as an admin", async () => {
    const { w } = await pglite();
    const { inviteAdminAsSystemAdmin } = await load(
      "@root/server/actions/admins.ts",
    );
    const memberId = randomUUID();
    const invited = await inviteAdminAsSystemAdmin(w.db, {
      id: memberId,
      firstName: "Liam",
      lastName: "Patel",
      email: EMAIL,
    });
    expect(invited.ok, JSON.stringify(invited)).toBe(true);
    const { id: invitationId } = await w.invitationOf(memberId);
    const before = await kept(w, []);

    const refused = await w.cancel(invitationId);
    expect(refused, JSON.stringify(refused)).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect(Object.values(refused.fieldErrors).flat()).toEqual([
      "Only someone who can change permissions can cancel Liam's invitation, because Liam will be able to change them.\nAsk an admin to do it.",
    ]);
    expect(await kept(w, [])).toEqual(before);

    expect((await w.cancel(invitationId, w.admin)).ok).toBe(true);
    await expectGone(w, memberId);
  });

  it("Confirm a page left open can't upload a photo for someone whose invitation was cancelled", async () => {
    const { w } = await pglite();
    const { requestUpload } = await load("@root/server/actions/files.ts");
    const storage = await load("@root/server/storage/client.ts");
    storage.setStorage(createFakeR2({ now: () => w.clock.now() }).storage);
    open.push({ close: async () => storage.resetStorage() });
    const role = await w.insert(w.s.roles, { name: "Roster keeper" });
    await w.insert(w.s.rolePermissions, {
      roleId: role.id,
      permission: "manage-the-roster",
    });
    await w.insert(w.s.grants, {
      roleId: role.id,
      termId: w.term.id,
      memberId: w.plain.id,
    });
    const who = await w.invite();
    expect((await w.cancel(who.invitationId)).ok).toBe(true);

    const link = await requestUpload(w.db, w.as(w.plain), {
      kind: "profile-photo",
      contentType: "image/jpeg",
      size: 10_000,
      belongsToType: "member",
      belongsToId: who.memberId,
    });

    expect(link).toMatchObject({ ok: false, error: "not-found" });
    expect(await w.rows(w.s.storedFiles)).toEqual([]);
  });
});

type Who = Awaited<ReturnType<World["invite"]>>;

describeOnPostgres("Cancelling at the same moment as something else", () => {
  async function postgres() {
    process.env.APP_SWITCHES = "on";
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const t = await createPostgresDb();
    open.push(t);
    return { t, w: await world(t) };
  }

  /**
   * Starts both while the invitation's row is held, so neither can finish
   * before the other has begun, then lets them go. A request that never has to
   * wait just finishes. What one threw shows as its result.
   */
  async function together(
    t: Awaited<ReturnType<typeof createPostgresDb>>,
    memberId: string,
    first: () => Promise<any>,
    second: () => Promise<any>,
  ) {
    const release = await t.hold({
      text: "select 1 from invitations where member_id = $1 for update",
      values: [memberId],
    });
    // Async, so a request that throws at once still leaves the row to be let go.
    const settle = async (run: () => Promise<any>) => {
      try {
        return await run();
      } catch (error: any) {
        return { ok: false, threw: String(error?.cause ?? error) };
      }
    };
    const a = settle(first);
    await t.heldUp(1).catch(() => {});
    const b = settle(second);
    await t.heldUp(2).catch(() => {});
    await release();
    return [await a, await b] as const;
  }

  it.each(["accepting", "cancelling"])(
    "Confirm accepting and cancelling at once, %s first, either lets the person in or deletes everything",
    async (firstUp) => {
      const { t, w } = await postgres();
      const { acceptInvitation } = await load(
        "@root/server/actions/onboarding.ts",
      );
      const who = await w.invite();
      const [token] = await w.tokens();
      const accept = () =>
        acceptInvitation(
          w.db,
          { memberId: who.memberId },
          { token, password: "a-long-made-up-password" },
        );
      const cancel = () => w.cancel(who.invitationId);

      const results =
        firstUp === "accepting"
          ? await together(t, who.memberId, accept, cancel)
          : await together(t, who.memberId, cancel, accept);
      const [accepted, cancelled] =
        firstUp === "accepting" ? results : [results[1], results[0]];

      const accounts = (await w.rows(w.s.accounts)).filter(
        (a) => a.email === EMAIL,
      );
      if (accepted.ok) {
        expect(cancelled).toMatchObject({ ok: false, error: "invalid-input" });
        expect(Object.values(cancelled.fieldErrors).flat()).toEqual([
          `${NAME} already accepted this invitation.`,
        ]);
        expect((await w.memberById(who.memberId))?.accountId).toBeTruthy();
        expect((await w.invitationOf(who.memberId))?.acceptedAt).toBeTruthy();
        expect(accounts).toHaveLength(1);
      } else {
        expect(cancelled, JSON.stringify(cancelled)).toMatchObject({
          ok: true,
        });
        expect(accepted).toMatchObject({ ok: false, error: "not-found" });
        await expectGone(w, who.memberId);
        expect(accounts).toHaveLength(0);
      }
    },
  );

  // Both give someone still waiting a new email, so cancelling beside either
  // has to end the same way.
  describe.each([
    {
      doing: "resending",
      run: (w: World, who: Who) =>
        w.actions.resendInvitation(w.db, w.as(w.inviter), {
          invitationId: who.invitationId,
        }),
    },
    {
      doing: "changing the email",
      run: (w: World, who: Who) =>
        w.actions.changeInvitationEmail(w.db, w.as(w.inviter), {
          memberId: who.memberId,
          email: "liam.new@example.test",
        }),
    },
  ])("$doing", ({ doing, run }) => {
    it.each([doing, "cancelling"])(
      `Confirm ${doing} and cancelling at once, %s first, leaves no record, working link or email`,
      async (firstUp) => {
        const { t, w } = await postgres();
        const who = await w.invite();
        // Its first email has gone, so this makes a new link.
        await w.deliver();
        const before = w.sent().length;
        const other = () => run(w, who);
        const cancel = () => w.cancel(who.invitationId);
        const links = await w.tokens();

        const results =
          firstUp === doing
            ? await together(t, who.memberId, other, cancel)
            : await together(t, who.memberId, cancel, other);
        const [answered, cancelled] =
          firstUp === doing ? results : [results[1], results[0]];

        expect(cancelled, JSON.stringify(cancelled)).toMatchObject({
          ok: true,
        });
        // Nothing threw, and the one that found nothing says so. Cancelling
        // goes first and holds the member's row by the time the other request
        // starts, so that one has to find nothing: an ok would tell the officer
        // an invitation was sent when the record is gone.
        if (firstUp === "cancelling" || !answered.ok) {
          expect(answered, JSON.stringify(answered)).toMatchObject({
            ok: false,
            error: "not-found",
          });
        }
        await expectGone(w, who.memberId);
        for (const token of [...links, ...(await w.tokens())]) {
          expect(await w.lib.readInvitationLink(w.db, token)).toEqual({
            state: "expired",
          });
        }
        expect(await w.deliver()).toMatchObject({ failed: 0 });
        expect(w.sent()).toHaveLength(before);
        expect(
          await w.db
            .select()
            .from(w.s.members)
            .where(eq(w.s.members.id, who.memberId)),
        ).toHaveLength(0);
      },
    );
  });
});
