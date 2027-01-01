// Acceptance tests for the email an officer sends to a chosen group, server
// side: who may send, who is reached, each member's own copy, replies,
// batches that never send anyone twice, bounced members left out and
// listed, and who sees what was sent. Vitest (PGlite) with Gmail faked
// (fake-google.ts): nothing here calls real Gmail or QStash. The screens are in
// group-email.spec.ts; with the feature switch off the pages are in
// group-email.switches-off.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts   a "group-email" entry whose paths are ["/group-email"];
//                             featureForPath("/group-email") says "group-email"
//   server/actions/group-email.ts   (permission "email-a-group", feature "group-email")
//     sendGroupEmail(db, actor, input) -> { ok: true, data: { id } }
//       action name "group-email.send", one audit entry that names the subject
//       and never holds the message
//       input: {
//         id: string (uuid)       the form's key: sending the same id twice sends once
//         subject: string
//         body: string            HTML from the rich-text editor; "{first name}" is
//                                 each member's first name (preferred first name when set)
//         audience?: { accountTypeIds: string[]; groupIds: string[]; positionIds: string[] }
//                                 an account type reaches the types that build on it
//         savedFilterId?: string  one of the officer's saved filters, counted again when sent
//       }
//       Field errors (invalid-input): audience "Choose who gets this email." (nothing
//       chosen), subject "Add a subject.", body "Write a message.", body "HQ only
//       fills in {first name}. Change or remove {name}." for any other word in braces.
//       Saves one group_emails row (sentByMemberId, subject, sanitised body, savedFilterId,
//       recipientCount = copies to send, skippedBounced) and its group_email_audiences
//       rows, and queues the recipients as outbox rows of 25: the first keyed
//       "group-email:<id>", the next "group-email:<id>:1", ":2" and so on.
//       Members who were removed, and members whose email bounces, are left out; the
//       bounced ones are counted in skippedBounced.
//   server/email/group-email.ts
//     groupEmailHandlers({ google?: GoogleDeps }): Handlers   the handler for those rows'
//       kind; it sends through sendEmails() with the one job key "group-email:<id>", so a
//       retry skips the people already emailed and email_sends holds each address once.
//       Each copy: from the sending account, Reply-To the officer's members.email (not the
//       chapter's contact address), To the member alone, the subject as written, with the
//       member's first name in place of {first name} in both the HTML and plain text parts,
//       a footer "<Officer name> sent this to <audience> through APO App. Reply to reach
//       <first name>." and no unsubscribe link or List-Unsubscribe header.
//   server/jobs/handlers.ts   the real `handlers` has the rows' kind.
//   server/group-email.ts   (reads take the viewer's Access from loadAccess)
//     groupEmailPreview(db, access, audience) -> { count, bounced: { memberId, name }[] }
//       audience is the send's audience plus an optional savedFilterId. count is
//       everyone covered, bounced ones included, once each; bounced lists those whose
//       email bounces. Without email-a-group: count 0 and no names.
//     listGroupEmails(db, access) -> { id, subject, ... }[]   every group email sent,
//       whoever sent it, newest first, for anyone with email-a-group; nothing otherwise.
//     listGroupEmails(db, access, { limit, offset }) answers only those, newest first, in a
//       steady order when two were sent at the same moment.
//     countGroupEmails(db, access) -> number   how many there are; 0 without email-a-group.
//     getGroupEmail(db, access, id) -> null | { id, subject, body,
//       skipped: { memberId, name, email }[] }   the members left out because their
//       email bounces
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { accountSetting } from "../support/google-accounts.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const open: { close: () => Promise<void> }[] = [];
let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
afterEach(async () => {
  vi.unstubAllEnvs();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const SENDING = "notifications@example.test";
const NOW = new Date("2027-02-10T20:00:00Z");

// --- reading what Gmail got --------------------------------------------------

function unquote(body: string, encoding: string): string {
  const e = encoding.toLowerCase();
  if (e === "base64") return Buffer.from(body, "base64").toString("utf8");
  if (e === "quoted-printable") {
    const bytes: number[] = [];
    const joined = body.replace(/=\r?\n/g, "");
    for (let i = 0; i < joined.length; i++) {
      if (
        joined[i] === "=" &&
        /^[0-9A-F]{2}$/i.test(joined.slice(i + 1, i + 3))
      ) {
        bytes.push(parseInt(joined.slice(i + 1, i + 3), 16));
        i += 2;
      } else bytes.push(...Buffer.from(joined[i]!, "utf8"));
    }
    return Buffer.from(bytes).toString("utf8");
  }
  return body;
}
function splitHead(raw: string) {
  const i = raw.search(/\r?\n\r?\n/);
  return {
    head: raw.slice(0, i).replace(/\r?\n[ \t]+/g, " "),
    body: raw.slice(i).replace(/^\r?\n\r?\n/, ""),
  };
}
function headers(head: string) {
  const out: Record<string, string> = {};
  for (const line of head.split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at > 0)
      out[line.slice(0, at).toLowerCase()] = line.slice(at + 1).trim();
  }
  return out;
}
function decodeWords(v: string) {
  return v.replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_, k, t) =>
    k.toLowerCase() === "b"
      ? Buffer.from(t, "base64").toString("utf8")
      : unquote(t.replace(/_/g, " "), "quoted-printable"),
  );
}
const addressIn = (v: string) => {
  const m = /<([^>]+)>|([^\s<>,"]+@[^\s<>,"]+)/.exec(v);
  return (m?.[1] ?? m?.[2] ?? "").toLowerCase();
};
type Mail = {
  to: string;
  from: string;
  replyTo: string;
  subject: string;
  /** Every header line, lowercased names, for "is there a List-Unsubscribe". */
  headerNames: string[];
  text: string;
  html: string;
};
function readMessage(rawJson: string): Mail {
  const raw = Buffer.from(
    (JSON.parse(rawJson) as { raw: string }).raw,
    "base64url",
  ).toString("utf8");
  const top = splitHead(raw);
  const h = headers(top.head);
  const out = { text: "", html: "" };
  const walk = (head: Record<string, string>, body: string) => {
    const type = (head["content-type"] ?? "text/plain").toLowerCase();
    const boundary = /boundary="?([^";]+)"?/i.exec(head["content-type"] ?? "");
    if (type.startsWith("multipart/") && boundary) {
      for (const chunk of body.split("--" + boundary[1]).slice(1)) {
        if (chunk.startsWith("--")) break;
        const p = splitHead(chunk.replace(/^\r?\n/, ""));
        walk(headers(p.head), p.body);
      }
    } else {
      const decoded = unquote(body, head["content-transfer-encoding"] ?? "");
      if (type.startsWith("text/html")) out.html += decoded;
      else out.text += decoded;
    }
  };
  walk(h, top.body);
  return {
    to: addressIn(h.to ?? ""),
    from: addressIn(h.from ?? ""),
    replyTo: addressIn(h["reply-to"] ?? ""),
    subject: decodeWords(h.subject ?? ""),
    headerNames: Object.keys(h),
    text: out.text.replace(/[  ]/g, " "),
    html: out.html,
  };
}

// --- the world ---------------------------------------------------------------

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(NOW);
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: Any) =>
    (await db.insert(table).values(values).returning())[0] as Any;

  await db.insert(s.chapterSettings).values([
    { name: "name", value: "APO" },
    { name: "contactEmail", value: "contact@example.test" },
    { name: "timeZone", value: "America/Los_Angeles" },
  ]);
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  for (const name of ["group-email", "member-filters", "roster"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  let n = 0;
  const accountType = (name: string, extra: Record<string, unknown> = {}) =>
    insert(s.accountTypes, { name, pluralName: `${name}s`, ...extra });
  const member = async (
    spec: {
      firstName?: string;
      lastName?: string;
      preferredFirstName?: string;
      email?: string | null;
      typeId?: string;
      bounced?: boolean;
      removed?: boolean;
    } = {},
  ) => {
    const i = ++n;
    const m = await insert(s.members, {
      firstName: spec.firstName ?? "Test",
      lastName: spec.lastName ?? `Person${i}`,
      preferredFirstName: spec.preferredFirstName ?? null,
      email: spec.email === undefined ? `person${i}@example.test` : spec.email,
      emailBouncedAt: spec.bounced ? NOW : null,
      removedAt: spec.removed ? NOW : null,
    });
    if (spec.typeId) {
      await insert(s.memberAccountTypes, {
        memberId: m.id,
        termId: term.id,
        accountTypeId: spec.typeId,
      });
    }
    return m as { id: string; email: string | null };
  };
  const grantedOnly = async (
    spec: Parameters<typeof member>[0],
    ...permissions: string[]
  ) => {
    const m = await member(spec);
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
  const officer = await grantedOnly(
    {
      firstName: "Priya",
      lastName: "Raman",
      email: "priya.raman@example.test",
    },
    "email-a-group",
    "manage-the-roster",
  );

  const env = {
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
  };
  const setting = accountSetting("sending", SENDING, "1//0g-refresh-token");
  Object.assign(env, setting);
  // Pages and actions read the server's own environment.
  for (const [name, value] of Object.entries(setting)) vi.stubEnv(name, value);
  const google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "m1", threadId: "t1" } });
  const accepted: string[] = [];
  /** Addresses Gmail answers 503 for until removed: a send that fails midway. */
  const flaky = new Set<string>();
  const gmailFetch = (async (url: string, init?: RequestInit) => {
    if (url === SEND && init?.body) {
      if (flaky.has(readMessage(init.body as string).to))
        return new Response("{}", { status: 503 });
    }
    const response = await google.fetch(url, init);
    if (url === SEND && response.ok) accepted.push(init!.body as string);
    return response;
  }) as typeof globalThis.fetch;
  const mod = await load("@root/server/email/group-email.ts");
  const handlers = mod.groupEmailHandlers({
    google: { fetch: gmailFetch, sleep: async () => {}, env },
  });

  const actions = await load("@root/server/actions/group-email.ts");
  const memberFilters = await load("@root/server/actions/member-filters.ts");
  const { NO_FILTER } = await load("@root/server/members/table-view.ts");
  const { loadAccess } = await load("@root/server/permissions/check.ts");

  const rows = async (query: string, ...params: unknown[]) =>
    (await t.client.query(query, params)).rows as Record<string, Any>[];
  const everyone = { accountTypeIds: [], groupIds: [], positionIds: [] };
  const to = (over: Record<string, unknown> = {}) => ({
    ...everyone,
    ...over,
  });
  const send = (
    over: Record<string, unknown> = {},
    who: { memberId: string } | null = { memberId: officer.id },
  ) =>
    actions.sendGroupEmail(db, who, {
      id: randomUUID(),
      subject: "Chapter meeting moved",
      body: "<p>Hi {first name},</p><p>The meeting is now on Thursday.</p>",
      ...over,
    });
  const deliver = () => outbox.processOutbox(db, handlers);
  const sent = () => accepted.map(readMessage);
  const sentTo = () =>
    sent()
      .map((m) => m.to)
      .sort();
  const accessOf = (memberId: string) => loadAccess(db, memberId);

  return {
    ...t,
    s,
    insert,
    rows,
    term,
    member,
    accountType,
    grantedOnly,
    officer,
    flaky,
    to,
    send,
    deliver,
    sent,
    sentTo,
    accessOf,
    handlers,
    mod,
    outbox,
    reads: await load("@root/server/group-email.ts"),
    saveFilter: (who: { memberId: string }, name: string, parts: Any) =>
      memberFilters.saveMemberFilter(db, who, {
        name,
        filter: { ...NO_FILTER, ...parts },
      }),
    setSwitch: async (name: string, state: string) => {
      await t.client.query(
        "update feature_switch set state = $2 where name = $1",
        [name, state],
      );
      (await load("@root/server/features/check.ts")).clearSwitchCache();
    },
  };
}

// The first test in a worker also compiles the database template.
const SLOW = { timeout: 120_000 };

describe("the group-email switch", SLOW, () => {
  it("Confirm the group-email switch is on the list with the Group email page as its path", async () => {
    const list = await load("@root/server/features/list.ts");
    const entry = (list.FEATURES as { name: string; paths: string[] }[]).find(
      (f) => f.name === "group-email",
    );
    expect(
      entry,
      "a group-email entry in the feature switch list",
    ).toBeTruthy();
    expect(entry!.paths).toEqual(["/group-email"]);
    expect(list.featureForPath("/group-email")).toBe("group-email");
  });

  it("Confirm with the switch off sending, previewing and listing answer not found and nothing is saved or queued", async () => {
    const w = await world();
    await w.setSwitch("group-email", "off");
    const r = await w.send({ audience: w.to({ accountTypeIds: [] }) });
    expect(r).toEqual({ ok: false, error: "not-found" });
    expect(await w.rows("select 1 from group_emails")).toHaveLength(0);
    expect(await w.rows("select 1 from outbox")).toHaveLength(0);
    const access = await w.accessOf(w.officer.id);
    expect(await w.reads.listGroupEmails(w.db, access)).toEqual([]);
  });
});

describe("who can send", SLOW, () => {
  it("Confirm a member without Email a group is refused, even with Manage the roster, and nothing is saved or queued", async () => {
    const w = await world();
    const actives = await w.accountType("Active");
    await w.member({ typeId: actives.id });
    const rosterOnly = await w.grantedOnly({}, "manage-the-roster");
    const plain = await w.member();
    for (const who of [rosterOnly, plain]) {
      const r = await w.send(
        { audience: w.to({ accountTypeIds: [actives.id] }) },
        { memberId: who.id },
      );
      expect(r).toEqual({ ok: false, error: "forbidden" });
    }
    expect(
      await w.send({ audience: w.to({ accountTypeIds: [actives.id] }) }, null),
    ).toEqual({ ok: false, error: "not-signed-in" });
    expect(await w.rows("select 1 from group_emails")).toHaveLength(0);
    expect(await w.rows("select 1 from outbox")).toHaveLength(0);
  });

  it("Confirm a member without Email a group can't preview an audience or list what was sent", async () => {
    const w = await world();
    const actives = await w.accountType("Active");
    await w.member({ typeId: actives.id });
    const ok = await w.send({
      audience: w.to({ accountTypeIds: [actives.id] }),
      subject: "Spring kickoff",
    });
    expect(ok.ok).toBe(true);
    const plain = await w.accessOf((await w.member()).id);
    const preview = await w.reads
      .groupEmailPreview(w.db, plain, w.to({ accountTypeIds: [actives.id] }))
      .catch(() => ({ count: 0, bounced: [] }));
    expect(preview.count).toBe(0);
    expect(preview.bounced).toEqual([]);
    const listed = await w.reads
      .listGroupEmails(w.db, plain)
      .catch(() => [] as { subject: string }[]);
    expect(listed).toEqual([]);
  });
});

describe("who gets a copy", SLOW, () => {
  it("Confirm each member of the chosen account types gets their own copy with their first name filled in, preferred name first, and nobody else gets one", async () => {
    const w = await world();
    const actives = await w.accountType("Active");
    const pledges = await w.accountType("Pledge");
    const alumni = await w.accountType("Alumnus");
    await w.member({
      firstName: "Adaline",
      preferredFirstName: "Ada",
      email: "ada@example.test",
      typeId: actives.id,
    });
    await w.member({
      firstName: "Ben",
      email: "ben@example.test",
      typeId: pledges.id,
    });
    await w.member({ email: "old@example.test", typeId: alumni.id });

    const r = await w.send({
      audience: w.to({ accountTypeIds: [actives.id, pledges.id] }),
    });
    expect(r.ok).toBe(true);
    const run = await w.deliver();
    expect(run.failed).toBe(0);

    expect(w.sentTo()).toEqual(["ada@example.test", "ben@example.test"]);
    const copy = (to: string) => w.sent().find((m: Any) => m.to === to)!;
    for (const [address, name] of [
      ["ada@example.test", "Ada"],
      ["ben@example.test", "Ben"],
    ] as const) {
      const m = copy(address);
      expect(m.subject).toBe("Chapter meeting moved");
      expect(m.text).toContain(`Hi ${name},`);
      expect(m.html).toContain(`Hi ${name},`);
      expect(m.text).not.toContain("{first name}");
      expect(m.html).not.toContain("{first name}");
    }
    expect(copy("ada@example.test").text).not.toContain("Adaline");
  });

  it("Confirm choosing an account type also reaches the account types that build on it", async () => {
    const w = await world();
    const actives = await w.accountType("Active");
    const half = await w.accountType("Half active", {
      buildsOnId: actives.id,
    });
    await w.member({ email: "a@example.test", typeId: actives.id });
    await w.member({ email: "h@example.test", typeId: half.id });
    const other = await w.accountType("Alumnus");
    await w.member({ email: "x@example.test", typeId: other.id });

    await w.send({ audience: w.to({ accountTypeIds: [actives.id] }) });
    await w.deliver();
    expect(w.sentTo()).toEqual(["a@example.test", "h@example.test"]);
  });

  it("Confirm groups, positions and account types together reach each member once, and removed members are left out", async () => {
    const w = await world();
    const actives = await w.accountType("Active");
    const group = await w.insert(w.s.groups, { name: "Service" });
    const chair = await w.insert(w.s.positions, {
      groupId: group.id,
      name: "Chair",
    });
    const inBoth = await w.member({
      email: "both@example.test",
      typeId: actives.id,
    });
    const chairOnly = await w.member({ email: "chair@example.test" });
    for (const m of [inBoth, chairOnly]) {
      await w.insert(w.s.positionHolders, {
        positionId: chair.id,
        memberId: m.id,
        termId: w.term.id,
      });
    }
    await w.member({
      email: "gone@example.test",
      typeId: actives.id,
      removed: true,
    });

    const audience = w.to({
      accountTypeIds: [actives.id],
      groupIds: [group.id],
      positionIds: [chair.id],
    });
    const preview = await w.reads.groupEmailPreview(
      w.db,
      await w.accessOf(w.officer.id),
      audience,
    );
    expect(preview.count).toBe(2);
    await w.send({ audience });
    await w.deliver();
    expect(w.sentTo()).toEqual(["both@example.test", "chair@example.test"]);
    const [saved] = await w.rows("select * from group_emails");
    expect(saved!.sent_by_member_id).toBe(w.officer.id);
    const audiences = await w.rows(
      "select account_type_id, group_id, position_id from group_email_audiences where group_email_id = $1",
      saved!.id,
    );
    expect(audiences).toHaveLength(3);
  });

  it("Confirm a saved filter reaches the members it matches when the email is sent, not when it was saved, and the email keeps which filter", async () => {
    const w = await world();
    const alumni = await w.accountType("Alumnus");
    const actives = await w.accountType("Active");
    await w.member({ email: "first@example.test", typeId: alumni.id });
    await w.member({ email: "active@example.test", typeId: actives.id });
    const saved = await w.saveFilter({ memberId: w.officer.id }, "Alumni", {
      status: [alumni.id],
    });
    expect(saved.ok).toBe(true);
    await w.member({ email: "late@example.test", typeId: alumni.id });

    const preview = await w.reads.groupEmailPreview(
      w.db,
      await w.accessOf(w.officer.id),
      w.to({ savedFilterId: saved.data.id }),
    );
    expect(preview.count).toBe(2);
    const r = await w.send({ savedFilterId: saved.data.id });
    expect(r.ok).toBe(true);
    await w.deliver();
    expect(w.sentTo()).toEqual(["first@example.test", "late@example.test"]);
    const [row] = await w.rows("select saved_filter_id from group_emails");
    expect(row!.saved_filter_id).toBe(saved.data.id);
  });
});

describe("what each copy says and where replies go", SLOW, () => {
  it("Confirm each copy comes from the sending account, replies go to the officer's contact email rather than the chapter's, and there is no unsubscribe link", async () => {
    const w = await world();
    const actives = await w.accountType("Active");
    await w.member({ email: "ada@example.test", typeId: actives.id });
    await w.send({ audience: w.to({ accountTypeIds: [actives.id] }) });
    await w.deliver();

    const [m] = w.sent();
    expect(m!.from).toBe(SENDING);
    expect(m!.replyTo).toBe("priya.raman@example.test");
    expect(m!.replyTo).not.toBe("contact@example.test");
    expect(m!.headerNames).not.toContain("list-unsubscribe");
    expect(m!.headerNames).not.toContain("list-unsubscribe-post");
    expect(m!.text.toLowerCase()).not.toContain("unsubscribe");
    expect(m!.html.toLowerCase()).not.toContain("unsubscribe");
    expect(m!.text).toMatch(
      /Priya Raman sent this to Actives through APO App\. Reply to reach Priya\./,
    );
    expect(m!.html).toMatch(/Priya Raman sent this to Actives through/);
  });

  it("Confirm the message is stored with unsafe markup removed", async () => {
    const w = await world();
    const actives = await w.accountType("Active");
    await w.member({ typeId: actives.id });
    const r = await w.send({
      audience: w.to({ accountTypeIds: [actives.id] }),
      body: '<p onclick="steal()">Hi {first name},</p><script>alert(1)</script>',
    });
    expect(r.ok).toBe(true);
    const [row] = await w.rows("select body from group_emails");
    expect(row!.body).toContain("Hi {first name},");
    expect(row!.body).not.toMatch(/<script|onclick/i);
  });

  it("Confirm the form's mistakes come back as field errors and nothing is sent", async () => {
    const w = await world();
    const actives = await w.accountType("Active");
    await w.member({ typeId: actives.id });
    const audience = w.to({ accountTypeIds: [actives.id] });
    const errors = async (over: Record<string, unknown>) => {
      const r = await w.send(over);
      expect(r.ok).toBe(false);
      expect(r.error).toBe("invalid-input");
      return r.fieldErrors as Record<string, string[]>;
    };
    expect((await errors({ audience: w.to() })).audience).toContain(
      "Choose who gets this email.",
    );
    expect((await errors({ audience, subject: "  " })).subject).toContain(
      "Add a subject.",
    );
    expect((await errors({ audience, body: "<p></p>" })).body).toContain(
      "Write a message.",
    );
    expect(
      (await errors({ audience, body: "<p>Hi {name},</p>" })).body,
    ).toContain("The app only fills in first names. Change or remove {name}.");
    expect(await w.rows("select 1 from group_emails")).toHaveLength(0);
    expect(await w.rows("select 1 from outbox")).toHaveLength(0);
  });

  it("Confirm the first name merge tag passes in any capitals while another word in braces is still refused", async () => {
    const w = await world();
    const actives = await w.accountType("Active");
    await w.member({ typeId: actives.id });
    const audience = w.to({ accountTypeIds: [actives.id] });
    const ok = await w.send({
      audience,
      body: "<p>Hi {First Name}, and {FIRST NAME}.</p>",
    });
    expect(ok.ok).toBe(true);
    const refused = await w.send({
      audience,
      body: "<p>Hi {First Name}, {last name}.</p>",
    });
    expect(refused.ok).toBe(false);
    expect((refused.fieldErrors as Record<string, string[]>).body).toContain(
      "The app only fills in first names. Change or remove {last name}.",
    );
  });

  it("Confirm sending writes one audit entry that names the email and never holds the message", async () => {
    const w = await world();
    const actives = await w.accountType("Active");
    await w.member({ typeId: actives.id });
    await w.send({
      audience: w.to({ accountTypeIds: [actives.id] }),
      subject: "Spring kickoff",
      body: "<p>Secret plans for {first name}.</p>",
    });
    const entries = await w.rows(
      "select * from audit_log where action = 'group-email.send'",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]!.actor_member_id).toBe(w.officer.id);
    expect(entries[0]!.record_name).toBe("Spring kickoff");
    expect(entries[0]!.summary).not.toContain("Secret plans");
  });
});

describe("a big audience and retries", SLOW, () => {
  async function big(count: number) {
    const w = await world();
    const actives = await w.accountType("Active");
    for (let i = 0; i < count; i++) {
      await w.member({
        firstName: `Member${i}`,
        email: `member${i}@example.test`,
        typeId: actives.id,
      });
    }
    return { w, audience: w.to({ accountTypeIds: [actives.id] }) };
  }

  it("Confirm 150 recipients are queued 25 to a row, which the real job handlers carry out, and each address is recorded in email_sends", async () => {
    const { w, audience } = await big(150);
    const id = randomUUID();
    const r = await w.send({ id, audience });
    expect(r).toEqual({ ok: true, data: { id } });

    const queued = await w.rows("select key, kind from outbox");
    expect(queued.map((row: Any) => row.key).sort()).toEqual([
      `group-email:${id}`,
      ...[1, 2, 3, 4, 5].map((n) => `group-email:${id}:${n}`),
    ]);
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    expect(Object.keys(handlers)).toContain(queued[0]!.kind);

    const run = await w.deliver();
    expect(run).toEqual({ processed: 6, failed: 0 });
    expect(w.sentTo()).toHaveLength(150);
    expect(new Set(w.sentTo()).size).toBe(150);
    expect(
      w.sent().find((m: Any) => m.to === "member7@example.test")!.text,
    ).toContain("Hi Member7,");
    const records = await w.rows(
      "select address, sent_at from email_sends where job_key = $1",
      `group-email:${id}`,
    );
    expect(records).toHaveLength(150);
    expect(records.every((x: Any) => x.sent_at)).toBe(true);
  });

  it("Confirm a send that fails partway and is retried gives nobody a second copy and reaches everyone", async () => {
    const { w, audience } = await big(150);
    const id = randomUUID();
    await w.send({ id, audience });
    for (let i = 100; i < 120; i++) w.flaky.add(`member${i}@example.test`);

    const first = await w.deliver();
    expect(first.failed).toBeGreaterThan(0);
    const before = w.sentTo().length;
    expect(before).toBeGreaterThan(0);
    expect(before).toBeLessThan(150);

    w.flaky.clear();
    const second = await w.deliver();
    expect(second.failed).toBe(0);
    const to = w.sentTo();
    expect(to).toHaveLength(150);
    expect(new Set(to).size, "nobody gets two copies").toBe(150);
    const records = await w.rows(
      "select address, sent_at from email_sends where job_key = $1",
      `group-email:${id}`,
    );
    expect(records).toHaveLength(150);
    expect(records.every((x: Any) => x.sent_at)).toBe(true);
  });

  it("Confirm an email to more than 25 people says Sending until the last batch is done, and reaches each of them once", async () => {
    const { w, audience } = await big(60);
    const id = randomUUID();
    expect((await w.send({ id, audience })).ok).toBe(true);
    const email = async () =>
      w.reads.getGroupEmail(w.db, await w.accessOf(w.officer.id), id);

    // Gmail fails for one person in the last batch, so only that one waits.
    const [last] = await w.rows(
      `select m.email from outbox o
         join members m on m.id::text = o.payload->'memberIds'->>0
        where o.key = $1`,
      `group-email:${id}:2`,
    );
    w.flaky.add(last!.email);
    await w.deliver();
    expect(w.sentTo().length).toBeGreaterThanOrEqual(50);
    expect(w.sentTo().length).toBeLessThan(60);
    expect(await email()).toMatchObject({ sending: true, recipients: 60 });

    w.flaky.clear();
    await w.deliver();
    expect(w.sentTo()).toHaveLength(60);
    expect(new Set(w.sentTo()).size, "nobody gets two copies").toBe(60);
    expect(await email()).toMatchObject({ sending: false, sent: 60 });
  });

  it("Confirm pressing Send twice with the same form key saves and sends one email", async () => {
    const { w, audience } = await big(3);
    const id = randomUUID();
    const a = await w.send({ id, audience });
    const b = await w.send({ id, audience });
    expect(a.ok).toBe(true);
    expect(b.ok === true || b.error === "invalid-input").toBe(true);
    expect(await w.rows("select 1 from group_emails")).toHaveLength(1);
    expect(await w.rows("select 1 from outbox")).toHaveLength(1);
    await w.deliver();
    expect(w.sentTo()).toHaveLength(3);
  });
});

describe("members whose email bounces", SLOW, () => {
  it("Confirm bouncing members are skipped, counted, listed in the preview and on the email's page with their address, and get no copy", async () => {
    const w = await world();
    const actives = await w.accountType("Active");
    await w.member({ email: "fine@example.test", typeId: actives.id });
    const grace = await w.member({
      firstName: "Grace",
      lastName: "Liu",
      email: "grace@bounce.test",
      typeId: actives.id,
      bounced: true,
    });
    const noah = await w.member({
      firstName: "Noah",
      lastName: "Williams",
      email: "noah@bounce.test",
      typeId: actives.id,
      bounced: true,
    });
    const audience = w.to({ accountTypeIds: [actives.id] });

    const access = await w.accessOf(w.officer.id);
    const preview = await w.reads.groupEmailPreview(w.db, access, audience);
    expect(preview.count).toBe(3);
    expect(
      preview.bounced
        .map((b: { memberId: string; name: string }) => b.name)
        .sort(),
    ).toEqual(["Grace Liu", "Noah Williams"]);
    expect(
      preview.bounced.map((b: { memberId: string }) => b.memberId).sort(),
    ).toEqual([grace.id, noah.id].sort());

    const id = randomUUID();
    await w.send({ id, audience });
    const [row] = await w.rows("select * from group_emails where id = $1", id);
    expect(row!.skipped_bounced).toBe(2);
    await w.deliver();
    expect(w.sentTo()).toEqual(["fine@example.test"]);
    const sends = await w.rows(
      "select address from email_sends where job_key = $1",
      `group-email:${id}`,
    );
    expect(sends.map((x: Any) => x.address)).toEqual(["fine@example.test"]);

    const page = await w.reads.getGroupEmail(w.db, access, id);
    expect(page.skipped).toHaveLength(2);
    expect(
      page.skipped
        .map((x: { name: string; email: string }) => `${x.name} ${x.email}`)
        .sort(),
    ).toEqual([
      "Grace Liu grace@bounce.test",
      "Noah Williams noah@bounce.test",
    ]);
  });
});

describe("who sees what was sent", SLOW, () => {
  it("Confirm everyone with Email a group sees every group email sent, not only their own, newest first, and others see none", async () => {
    const w = await world();
    const actives = await w.accountType("Active");
    await w.member({ typeId: actives.id });
    const audience = w.to({ accountTypeIds: [actives.id] });
    const second = await w.grantedOnly(
      { firstName: "Sam", lastName: "Other" },
      "email-a-group",
    );

    const clock = await load("@root/server/clock.ts");
    const early = await w.send({ audience, subject: "From Priya" });
    clock.pinClock(new Date(NOW.getTime() + 3_600_000));
    const late = await w.send(
      { audience, subject: "From Sam" },
      { memberId: second.id },
    );
    expect(early.ok && late.ok).toBe(true);

    for (const who of [w.officer, second]) {
      const listed = await w.reads.listGroupEmails(
        w.db,
        await w.accessOf(who.id),
      );
      expect(listed.map((x: { subject: string }) => x.subject)).toEqual([
        "From Sam",
        "From Priya",
      ]);
    }
    const plain = await w.accessOf((await w.member()).id);
    const none = await w.reads
      .listGroupEmails(w.db, plain)
      .catch(() => [] as unknown[]);
    expect(none).toEqual([]);
    const page = await w.reads
      .getGroupEmail(w.db, plain, early.data.id)
      .catch(() => null);
    expect(page ?? null).toBeNull();
    const seen = await w.reads.getGroupEmail(
      w.db,
      await w.accessOf(second.id),
      early.data.id,
    );
    expect(seen.subject).toBe("From Priya");
  });
});

describe("a page of what was sent", SLOW, () => {
  /** Puts sent emails straight into the database, as they'd be after the job. */
  async function sentAt(
    w: Awaited<ReturnType<typeof world>>,
    subjects: string[],
    when: (i: number) => Date,
  ) {
    await w.db.insert(w.s.groupEmails).values(
      subjects.map((subject, i) => ({
        id: randomUUID(),
        sentByMemberId: w.officer.id,
        subject,
        body: "<p>Hi {first name},</p>",
        sentAt: when(i),
        recipientCount: 1,
        skippedBounced: 0,
      })),
    );
  }
  const subjects = (list: { subject: string }[]) => list.map((x) => x.subject);

  it("Confirm a limit and an offset answer only those emails, newest first, and without them every one is listed", async () => {
    const w = await world();
    const names = Array.from({ length: 7 }, (_, i) => `Email ${i}`);
    await sentAt(w, names, (i) => new Date(NOW.getTime() + i * 60_000));
    const access = await w.accessOf(w.officer.id);
    const newest = [...names].reverse();

    const list = (page?: { limit: number; offset: number }) =>
      w.reads.listGroupEmails(w.db, access, page).then(subjects);
    expect(await list({ limit: 3, offset: 0 })).toEqual(newest.slice(0, 3));
    expect(await list({ limit: 3, offset: 3 })).toEqual(newest.slice(3, 6));
    expect(await list({ limit: 3, offset: 6 })).toEqual(newest.slice(6));
    expect(await list()).toEqual(newest);
  });

  it("Confirm emails sent at the same moment never repeat or go missing between pages", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    await sentAt(
      w,
      Array.from({ length: 40 }, (_, i) => `Tie ${i}`),
      () => NOW,
    );
    const access = await w.accessOf(w.officer.id);
    const ids = async (page?: { limit: number; offset: number }) =>
      (await w.reads.listGroupEmails(w.db, access, page)).map(
        (x: { id: string }) => x.id,
      );
    const all = await ids();
    expect(new Set(all).size).toBe(40);

    const seen: string[] = [];
    for (let offset = 0; offset < 40; offset += 7) {
      const page = await ids({ limit: 7, offset });
      seen.push(...page);
      // A change to an email already read moves it where it's stored.
      await w.db
        .update(w.s.groupEmails)
        .set({ recipientCount: 2 })
        .where(eq(w.s.groupEmails.id, page[0]!));
    }
    expect(seen).toEqual(all);
  });

  it("Confirm the count is of every email sent, and someone who may not see them gets none and a count of 0", async () => {
    const w = await world();
    const access = await w.accessOf(w.officer.id);
    expect(await w.reads.countGroupEmails(w.db, access)).toBe(0);
    await sentAt(w, ["One", "Two", "Three"], () => NOW);
    expect(await w.reads.countGroupEmails(w.db, access)).toBe(3);

    const plain = await w.accessOf((await w.member()).id);
    expect(await w.reads.countGroupEmails(w.db, plain)).toBe(0);
    expect(
      await w.reads.listGroupEmails(w.db, plain, { limit: 2, offset: 0 }),
    ).toEqual([]);
  });
});

describe("who the footer says it went to", SLOW, () => {
  /** An officer's two account types, the second building on the first. */
  async function builtOn() {
    const w = await world();
    const actives = await w.accountType("Active");
    const half = await w.accountType("Half active", { buildsOnId: actives.id });
    await w.member({ email: "h@example.test", typeId: half.id });
    const group = await w.insert(w.s.groups, { name: "Service" });
    const chair = await w.insert(w.s.positions, {
      groupId: group.id,
      name: "Chair",
    });
    return { w, actives, half, group, chair };
  }

  async function footers(w: Awaited<ReturnType<typeof world>>) {
    await w.deliver();
    const copy = w.sent().find((m: Any) => m.to === "h@example.test")!;
    return [copy.text, copy.html].map((part) => part.replace(/\s+/g, " "));
  }

  it("Confirm the copy a member gets through a type that builds on the chosen one names the chosen type and then theirs", async () => {
    const { w, actives } = await builtOn();
    await w.send({ audience: w.to({ accountTypeIds: [actives.id] }) });
    for (const part of await footers(w)) {
      expect(part).toContain(
        "sent this to Actives, Half actives through APO App",
      );
    }
  });

  it("Confirm the footer names what was chosen before the types it brings along", async () => {
    const { w, actives, chair } = await builtOn();
    await w.send({
      audience: w.to({
        accountTypeIds: [actives.id],
        positionIds: [chair.id],
      }),
    });
    for (const part of await footers(w)) {
      expect(part).toContain(
        "sent this to Actives, Chair, Half actives through APO App",
      );
    }
  });

  it("Confirm more than three names are cut to three and a count, account types first, then the saved filter, groups and positions", async () => {
    const { w, actives, group, chair } = await builtOn();
    const alumni = await w.accountType("Alumnus");
    await w.member({ email: "x@example.test", typeId: alumni.id });
    const saved = await w.saveFilter(
      { memberId: w.officer.id },
      "Old friends",
      {
        status: [alumni.id],
      },
    );
    expect(saved.ok).toBe(true);
    const r = await w.send({
      audience: w.to({
        accountTypeIds: [actives.id],
        groupIds: [group.id],
        positionIds: [chair.id],
      }),
      savedFilterId: saved.data.id,
    });
    expect(r.ok).toBe(true);
    for (const part of await footers(w)) {
      expect(part).toContain(
        "sent this to Actives, Old friends, Service and 2 more through APO App",
      );
    }
  });
});

describe("two positions with one name", SLOW, () => {
  it("Confirm the email's footer writes a position with its group when another has the same name, even when only one is chosen, and just the name of one nobody else has", async () => {
    const w = await world();
    const holder = await w.member({ email: "h@example.test" });
    const position = async (group: string, name: string) => {
      const g = await w.insert(w.s.groups, { name: group });
      const p = await w.insert(w.s.positions, { groupId: g.id, name });
      await w.insert(w.s.positionHolders, {
        positionId: p.id,
        memberId: holder.id,
        termId: w.term.id,
      });
      return p.id as string;
    };
    const east = await position("East House", "Warden");
    const west = await position("West House", "Warden");
    const porter = await position("North House", "Porter");

    // The text and html footers of the holder's copy of this email.
    const footers = async (subject: string, positionIds: string[]) => {
      const r = await w.send({ subject, audience: w.to({ positionIds }) });
      expect(r.ok).toBe(true);
      await w.deliver();
      const copy = w
        .sent()
        .find((m: Any) => m.to === "h@example.test" && m.subject === subject)!;
      return [copy.text, copy.html].map((part) => part.replace(/\s+/g, " "));
    };
    const saysTo = (part: string, ...orders: string[]) =>
      expect(
        orders.some((o) => part.includes(`sent this to ${o} through APO App`)),
        part,
      ).toBe(true);

    for (const part of await footers("Both", [east, west])) {
      saysTo(
        part,
        "Warden (East House), Warden (West House)",
        "Warden (West House), Warden (East House)",
      );
    }
    for (const part of await footers("One", [east])) {
      saysTo(part, "Warden (East House)");
    }
    for (const part of await footers("Alone", [porter])) {
      saysTo(part, "Porter");
    }
    for (const part of await footers("Different", [east, porter])) {
      saysTo(
        part,
        "Warden (East House), Porter",
        "Porter, Warden (East House)",
      );
    }
  });
});
