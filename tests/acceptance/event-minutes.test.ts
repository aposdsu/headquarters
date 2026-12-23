// Acceptance tests for an event's minutes, server side: a Google Doc from the
// chapter's Drive, linked on the event's page. Who may link it, what the check
// refuses, who is told, what the daily check does with it, and the feature
// switch. Vitest + PGlite, the fake Google (fake-google-server.ts, started here)
// and the example web (link-test-pages.ts). Nothing reaches Google. The screens
// are in event-minutes.spec.ts.
//
// The surface these tests build to (written before any code):
//   table event_minutes (schema.ts: eventMinutes)
//   server/features/entries/minutes.ts: the "minutes" switch
//   server/event-minutes.ts
//     getEventMinutes(db, access, eventId)
//       -> { url, name, modifiedAt: Date | null, linkedById: string | null,
//            unavailable: boolean } | null
//   server/actions/event-minutes.ts, each (db, actor, input) -> ActionResult
//     checkMinutesLink({ eventId, url, accessToken? })   a read
//     turnOnMinutesSharing({ eventId, url, accessToken })
//       both -> { status: "passed", doc: { name, url }, notifies, replaces,
//                 turnedOn? } | { status: "not-a-doc" | "outside-drive" |
//                 "already-linked" | "not-shared" | "sign-in" | "not-found" |
//                 "unreachable" | "not-a-link" | "wrong-account" }
//     linkMinutes({ eventId, url, accessToken? }) -> { name, notified, changed }
//     unlinkMinutes({ eventId })
//   server/shared-files/daily-check.ts: checkSharedFiles(errors) checks minutes too
//
// Dates: the event is on Sun, Mar 14, 2027; "today" is Mar 15.
import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { startFakeGoogle } from "./fake-drive-uploads.ts";
import { startLinkPages, type LinkPages } from "./link-test-pages.ts";
import { acceptInvitation } from "./accept-invitation.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

const CREATED = new Date("2027-02-10T20:00:00Z");
const TODAY = new Date("2027-03-15T17:00:00Z");
const EDITED = "2027-03-15T16:40:00.000Z";
const EDITED_AGAIN = "2027-03-16T01:05:00.000Z";
const NOBODY = "00000000-0000-4000-8000-000000000000";
const DOC = "application/vnd.google-apps.document";
const OUTSIDER = "someone@elsewhere.test";

let pages: LinkPages;
let google: Awaited<ReturnType<typeof startFakeGoogle>>;
const open: { close: () => Promise<void> }[] = [];
const saved: Record<string, string | undefined> = {};
const ENV = [
  "APP_TEST_PAGES",
  "LINK_TEST_ADDRESS",
  "GOOGLE_TEST_URL",
  "GOOGLE_API_KEY",
  "APP_SWITCHES",
  "BETTER_AUTH_URL",
  "BETTER_AUTH_SECRET",
];

beforeAll(async () => {
  pages = await startLinkPages();
  google = await startFakeGoogle();
});
afterAll(async () => {
  await pages.close();
  await google.close();
});
beforeEach(() => {
  for (const name of ENV) saved[name] = process.env[name];
  delete process.env.APP_SWITCHES;
  process.env.APP_TEST_PAGES = "1";
  process.env.LINK_TEST_ADDRESS = pages.address;
  process.env.GOOGLE_TEST_URL = google.url;
  process.env.GOOGLE_API_KEY = "test-api-key";
  process.env.BETTER_AUTH_URL = "https://hq.example.test";
  process.env.BETTER_AUTH_SECRET = "test-only-secret-0123456789abcdefghijklmn";
});
afterEach(async () => {
  for (const name of ENV) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  (await load("server/clock.ts")).unpinClock();
  (await load("server/features/check.ts")).clearSwitchCache();
  while (open.length) await open.pop()!.close();
});

// ---- Drive ------------------------------------------------------------------

let docNumber = 0;

type DocSettings = {
  name?: string;
  mimeType?: string;
  owner?: string;
  driveId?: string;
  anyone?: boolean;
  trashed?: boolean;
  shareable?: boolean;
  resourceKey?: string;
  modifiedTime?: string;
};

/** A file in the fake Drive: a Doc in a chapter shared drive that anyone can open, unless told otherwise. */
async function driveDoc(settings: DocSettings = {}) {
  const n = ++docNumber;
  const id = `1minutes${String(n).padStart(4, "0")}abcdefghijklmnopqrstu`;
  let current: DocSettings = {
    name: `Chapter meeting minutes ${n}`,
    mimeType: DOC,
    driveId: "exec-shared-drive",
    modifiedTime: EDITED,
    ...settings,
  };
  const put = async (change: DocSettings = {}) => {
    current = { ...current, ...change };
    const r = await fetch(`${google.url}/__fake/drive-file`, {
      method: "POST",
      body: JSON.stringify({ id, ...current }),
    });
    expect(r.status).toBe(200);
  };
  await put();
  return {
    id,
    name: current.name!,
    url: `https://docs.google.com/document/d/${id}/edit`,
    change: put,
    /** Google stops answering about this one file, or answers again. */
    silent: (on: boolean) =>
      fetch(`${google.url}/__fake/upload-mode`, {
        method: "POST",
        body: JSON.stringify({ key: id, mode: on ? "unavailable" : "ok" }),
      }),
    anyoneNow: async () =>
      (
        (await (
          await fetch(`${google.url}/__fake/drive-file?id=${id}`)
        ).json()) as { anyone: boolean }
      ).anyone,
    writes: async () =>
      (await (
        await fetch(`${google.url}/__fake/drive-writes?id=${id}`)
      ).json()) as unknown[],
  };
}

const pickerToken = (account: string) => `picker-${account}-0123abcd`;

// ---- the chapter ------------------------------------------------------------

type Person = { id: string; memberId: string };

async function world(minutesSwitch: "off" | "some" | "everyone" = "everyone") {
  const clock = await load("server/clock.ts");
  clock.pinClock(CREATED);
  const { createTestDb } = await load("tests/support/db.ts");
  const s = await load("server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as any;
  const clearCache = async () =>
    (await load("server/features/check.ts")).clearSwitchCache();

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  for (const name of ["requirements", "events", "notifications"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  await insert(s.featureSwitches, { name: "minutes", state: minutesSwitch });
  await insert(s.chapterSettings, {
    name: "workspaceDomain",
    value: "example.org",
  });
  await clearCache();

  const setSwitch = async (name: string, state: string) => {
    await db
      .insert(s.featureSwitches)
      .values({ name, state })
      .onConflictDoUpdate({ target: s.featureSwitches.name, set: { state } });
    await clearCache();
  };

  let n = 0;
  const member = async (over: Record<string, unknown> = {}) => {
    n += 1;
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${n}`,
      email: `person${n}@example.test`,
      ...over,
    });
    await acceptInvitation(db, m);
    return { id: m.id, memberId: m.id } as Person;
  };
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

  const brothers = await insert(s.accountTypes, { name: "Minutes brothers" });
  /** A member of the account type a restricted meeting is for. */
  const brother = async (over: Record<string, unknown> = {}) => {
    const m = await member(over);
    await insert(s.memberAccountTypes, {
      memberId: m.id,
      termId: term.id,
      accountTypeId: brothers.id,
    });
    return m;
  };

  // Whoever makes a requirement edits its calendar. The meetings below sit on
  // that calendar, so this member can edit them, and sees even a restricted one.
  const setter = await grantedOnly("set-requirements");
  const requirement = await (
    await load("server/actions/requirements.ts")
  ).createRequirement(db, setter, { name: "Service", kind: "hours" });
  const editor = await grantedOnly("edit-all-calendars");
  const organiser = await member();
  const chair = await member();
  const manager = await grantedOnly("manage-shared-files");
  const plain = await member();

  /** A meeting with its own organiser and chair; `restricted` is for brothers only. */
  const meeting = async (
    options: { restricted?: boolean; title?: string } = {},
  ) => {
    const r = await (
      await load("server/actions/events.ts")
    ).createEvent(db, editor, {
      title: options.title ?? "Chapter meeting",
      starts: "2027-03-14T14:00",
      ends: "2027-03-14T16:00",
      attendCredit: [{ requirementId: requirement.data.id, credit: "2h" }],
      ...(options.restricted
        ? { whoCanSee: { accountTypeIds: [brothers.id] } }
        : {}),
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const id = r.data.id as string;
    await db
      .update(s.events)
      .set({ organiserMemberId: organiser.id })
      .where(eq(s.events.id, id));
    await insert(s.eventChairs, { eventId: id, memberId: chair.id });
    return id;
  };

  const actions = () => load("server/actions/event-minutes.ts");
  const check = async (who: Person | null, input: object) =>
    (await actions()).checkMinutesLink(db, who, input);
  const turnOn = async (who: Person | null, input: object) =>
    (await actions()).turnOnMinutesSharing(db, who, input);
  const link = async (who: Person | null, input: object) =>
    (await actions()).linkMinutes(db, who, input);
  const unlink = async (who: Person | null, input: object) =>
    (await actions()).unlinkMinutes(db, who, input);
  const access = async (who: Person) =>
    (await load("server/permissions/check.ts")).loadAccess(db, who.id);
  const view = async (who: Person, eventId: string) =>
    (await load("server/event-minutes.ts")).getEventMinutes(
      db,
      await access(who),
      eventId,
    );

  const rows = async () => (await db.select().from(s.eventMinutes)) as any[];
  const audits = async () => (await db.select().from(s.auditLog)) as any[];
  const notices = async (kind?: string) =>
    ((await db.select().from(s.notifications)) as any[]).filter((x) =>
      kind ? x.kind === kind : /^minutes-|^file-stopped/.test(x.kind),
    );
  const emails = async () =>
    ((await db.select().from(s.outbox)) as any[]).filter(
      (o) => o.kind === "notification-email",
    );

  /** A Doc put straight into the table, as if linked before today. */
  const linked = async (
    eventId: string,
    doc: { id: string; name: string; url: string },
    by: Person = organiser,
    over: Record<string, unknown> = {},
  ) =>
    insert(s.eventMinutes, {
      eventId,
      driveFileId: doc.id,
      url: doc.url,
      name: doc.name,
      fileModifiedAt: new Date(EDITED),
      linkedByMemberId: by.id,
      ...over,
    });

  const reported: unknown[] = [];
  const morning = async (): Promise<void> => {
    const { checkSharedFiles } = await load(
      "server/shared-files/daily-check.ts",
    );
    await checkSharedFiles({
      captureException: (e: unknown) => void reported.push(e),
    })({ db, qstash: null });
  };

  clock.pinClock(TODAY);
  return {
    db,
    s,
    term,
    setter,
    brothers: brothers as { id: string },
    insert,
    setSwitch,
    member,
    brother,
    grantedOnly,
    editor,
    organiser,
    chair,
    manager,
    plain,
    meeting,
    check,
    turnOn,
    link,
    unlink,
    access,
    view,
    rows,
    audits,
    notices,
    emails,
    linked,
    morning,
  };
}

const ids = (rows: { memberId: string }[]) =>
  rows.map((r) => r.memberId).sort();
const idsOf = (people: Person[]) => people.map((p) => p.id).sort();
const sentence = (parts: { text: string }[]) =>
  parts.map((p) => p.text).join("");
const bold = (parts: { text: string; bold?: boolean }[]) =>
  parts.filter((p) => p.bold).map((p) => p.text);

/** The data of an action that must have worked. */
function data(result: any) {
  expect(result.ok, JSON.stringify(result)).toBe(true);
  return result.data;
}

// ---- who may ----------------------------------------------------------------

describe("Who may link an event's minutes", () => {
  it("Confirm the organiser, a chair, anyone who can edit the event and anyone who manages shared files may link any Google Doc in the chapter's Drive, with no position account", async () => {
    const w = await world();
    for (const who of [w.organiser, w.chair, w.editor, w.manager]) {
      const eventId = await w.meeting();
      const doc = await driveDoc();
      expect(data(await w.check(who, { eventId, url: doc.url })).status).toBe(
        "passed",
      );
      expect(data(await w.link(who, { eventId, url: doc.url }))).toMatchObject({
        name: doc.name,
        changed: false,
      });
      expect(await w.view(w.plain, eventId)).toMatchObject({
        url: doc.url,
        name: doc.name,
        linkedById: who.id,
        unavailable: false,
      });
      data(await w.unlink(who, { eventId }));
      expect(await w.view(w.plain, eventId)).toBeNull();
    }
  });

  it("Confirm a member who can see the event but has none of those parts is refused, signed up or not, and nobody signed in is too, with nothing changed", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const [doc, other] = [await driveDoc(), await driveDoc()];
    await w.linked(eventId, doc);
    const signedUp = await w.member();
    await w.insert(w.s.eventSignUps, { eventId, memberId: signedUp.id });
    const before = (await w.audits()).length;
    for (const who of [w.plain, signedUp]) {
      const input = { eventId, url: other.url };
      for (const r of [
        await w.check(who, input),
        await w.turnOn(who, {
          ...input,
          accessToken: pickerToken("a@example.org"),
        }),
        await w.link(who, input),
        await w.unlink(who, { eventId }),
      ]) {
        expect(r).toEqual({ ok: false, error: "forbidden" });
      }
    }
    expect((await w.link(null, { eventId, url: other.url })).error).toBe(
      "not-signed-in",
    );
    expect((await w.unlink(null, { eventId })).error).toBe("not-signed-in");
    expect((await w.rows()).map((r) => r.driveFileId)).toEqual([doc.id]);
    expect((await w.audits()).length).toBe(before);
    expect(await w.notices()).toEqual([]);
  });

  it("Confirm someone who can't see the event, even one who manages shared files, gets not found from every action and sees no minutes", async () => {
    const w = await world();
    const eventId = await w.meeting({ restricted: true });
    const doc = await driveDoc();
    await w.linked(eventId, doc);
    const brother = await w.brother();
    expect(await w.view(brother, eventId)).toMatchObject({ name: doc.name });
    for (const who of [w.plain, w.manager]) {
      expect(await w.view(who, eventId)).toBeNull();
      const input = { eventId, url: doc.url };
      for (const r of [
        await w.check(who, input),
        await w.turnOn(who, {
          ...input,
          accessToken: pickerToken("a@example.org"),
        }),
        await w.link(who, input),
        await w.unlink(who, { eventId }),
      ]) {
        expect(r).toEqual({ ok: false, error: "not-found" });
      }
    }
    expect(await w.rows()).toHaveLength(1);
  });

  it("Confirm an event that doesn't exist, and unlinking where there are no minutes, answer not found", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const doc = await driveDoc();
    expect(
      (await w.link(w.manager, { eventId: NOBODY, url: doc.url })).error,
    ).toBe("not-found");
    expect((await w.unlink(w.manager, { eventId })).error).toBe("not-found");
  });
});

// ---- the check --------------------------------------------------------------

describe("Checking a link for minutes", () => {
  it("Confirm a Doc anyone can open, in a chapter account's Drive or any shared drive, passes with its name, address, how many will be told and what it replaces, and changes nothing", async () => {
    const w = await world();
    const eventId = await w.meeting({ restricted: true });
    const brother = await w.brother();
    const before = (await w.audits()).length;
    for (const doc of [
      await driveDoc(),
      await driveDoc({ driveId: "another-groups-drive" }),
      await driveDoc({ driveId: undefined, owner: "secretary@example.org" }),
    ]) {
      const answer = data(
        await w.check(w.organiser, { eventId, url: `${doc.url}#heading=h.1` }),
      );
      expect(answer).toMatchObject({
        status: "passed",
        doc: { name: doc.name, url: doc.url },
        // The organiser, the chair, the two who can edit it and the one brother.
        notifies: [w.organiser, w.chair, w.editor, w.setter, brother].length,
        replaces: null,
      });
      expect(JSON.stringify(answer)).not.toContain("secretary@example.org");
    }
    expect(await w.rows()).toEqual([]);
    expect((await w.audits()).length).toBe(before);
    expect(await w.notices()).toEqual([]);
  });

  it("Confirm anything but a Google Doc is refused as not a Doc, wherever it is and whoever can open it", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const sheet = await driveDoc({
      mimeType: "application/vnd.google-apps.spreadsheet",
    });
    const pdf = await driveDoc({ mimeType: "application/pdf" });
    // Wrong kind, wrong Drive and not shared: the kind is the first thing wrong.
    const all = await driveDoc({
      mimeType: "application/pdf",
      driveId: undefined,
      owner: OUTSIDER,
      anyone: false,
    });
    for (const url of [
      `https://docs.google.com/spreadsheets/d/${sheet.id}/edit`,
      `https://drive.google.com/file/d/${pdf.id}/view`,
      `https://drive.google.com/file/d/${all.id}/view`,
      "http://news.test/article?t=minutes",
    ]) {
      expect(data(await w.check(w.organiser, { eventId, url })), url).toEqual({
        status: "not-a-doc",
      });
      const r = await w.link(w.organiser, { eventId, url });
      expect(r.error, url).toBe("invalid-input");
      expect(r.fieldErrors.url, url).toBeDefined();
    }
    expect(await w.rows()).toEqual([]);
  });

  it("Confirm a Doc outside the chapter's Drive is refused whether or not Google names its owner, and the owner's address is never in the answer", async () => {
    const w = await world();
    const eventId = await w.meeting();
    for (const owner of [OUTSIDER, ""]) {
      const doc = await driveDoc({ driveId: undefined, owner });
      const r = await w.check(w.organiser, { eventId, url: doc.url });
      expect(data(r)).toEqual({ status: "outside-drive" });
      expect(JSON.stringify(r)).not.toContain(OUTSIDER);
      const refused = await w.link(w.organiser, { eventId, url: doc.url });
      expect(refused.error).toBe("invalid-input");
      expect(JSON.stringify(refused)).not.toContain(OUTSIDER);
    }
    expect(await w.rows()).toEqual([]);
  });

  it("Confirm a Doc that asks people to sign in, one that doesn't exist, one Google won't answer about and text that isn't a link are each told apart and never linked", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const closed = await driveDoc({ anyone: false });
    const silent = await driveDoc();
    await silent.silent(true);
    const missing =
      "https://docs.google.com/document/d/1nothingatallhere0000/edit";
    for (const [url, status] of [
      [closed.url, "sign-in"],
      [missing, "not-found"],
      [silent.url, "unreachable"],
      ["the minutes", "not-a-link"],
    ] as const) {
      expect(data(await w.check(w.organiser, { eventId, url })), url).toEqual({
        status,
      });
      const r = await w.link(w.organiser, { eventId, url });
      expect(r.error, url).toBe("invalid-input");
      expect(r.fieldErrors.url, url).toBeDefined();
    }
    expect(await w.rows()).toEqual([]);
    expect(await w.notices()).toEqual([]);
  });

  it("Confirm the Doc the event already has is refused as already linked, by any of its addresses, and tells nobody again, while another event may link it", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const doc = await driveDoc();
    data(await w.link(w.organiser, { eventId, url: doc.url }));
    const told = (await w.notices()).length;
    for (const url of [doc.url, `https://drive.google.com/open?id=${doc.id}`]) {
      expect(data(await w.check(w.organiser, { eventId, url }))).toEqual({
        status: "already-linked",
      });
      expect((await w.link(w.organiser, { eventId, url })).error).toBe(
        "invalid-input",
      );
    }
    expect((await w.notices()).length).toBe(told);
    data(
      await w.link(w.organiser, { eventId: await w.meeting(), url: doc.url }),
    );
  });

  it("Confirm a Doc chosen with Google's picker is checked with a position account only: not shared, someone else's account and no position account are told apart", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const account = "secretary@example.org";
    const group = await w.insert(w.s.groups, { name: "Minutes group" });
    const position = await w.insert(w.s.positions, {
      groupId: group.id,
      name: "Secretary",
      accountEmail: account,
    });
    await w.insert(w.s.positionHolders, {
      positionId: position.id,
      memberId: w.organiser.id,
      termId: w.term.id,
    });
    const doc = await driveDoc({ anyone: false });
    const input = { eventId, url: doc.url };
    expect(
      data(
        await w.check(w.organiser, {
          ...input,
          accessToken: pickerToken(account),
        }),
      ),
    ).toEqual({ status: "not-shared" });
    expect(
      data(
        await w.check(w.organiser, {
          ...input,
          accessToken: pickerToken("other@example.org"),
        }),
      ),
    ).toEqual({ status: "wrong-account", accounts: [account] });
    expect(
      (
        await w.check(w.chair, {
          ...input,
          accessToken: pickerToken(account),
        })
      ).error,
    ).toBe("forbidden");
  });

  it("Confirm turning on link sharing makes a picked Doc pass and is written in the audit log, and HQ changes nothing in Drive for a file that could never be minutes", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const account = "secretary@example.org";
    const group = await w.insert(w.s.groups, { name: "Minutes group" });
    const position = await w.insert(w.s.positions, {
      groupId: group.id,
      name: "Secretary",
      accountEmail: account,
    });
    await w.insert(w.s.positionHolders, {
      positionId: position.id,
      memberId: w.organiser.id,
      termId: w.term.id,
    });
    const accessToken = pickerToken(account);
    const pdf = await driveDoc({ mimeType: "application/pdf", anyone: false });
    const outside = await driveDoc({
      driveId: undefined,
      owner: OUTSIDER,
      anyone: false,
    });
    const before = (await w.audits()).length;
    for (const [doc, status] of [
      [pdf, "not-a-doc"],
      [outside, "outside-drive"],
    ] as const) {
      expect(
        data(
          await w.turnOn(w.organiser, { eventId, url: doc.url, accessToken }),
        ),
      ).toEqual({ status });
      expect(await doc.writes()).toEqual([]);
      expect(await doc.anyoneNow()).toBe(false);
    }
    const stuck = await driveDoc({ anyone: false, shareable: false });
    expect(
      data(
        await w.turnOn(w.organiser, { eventId, url: stuck.url, accessToken }),
      ),
    ).toEqual({ status: "sign-in" });
    expect((await w.audits()).length).toBe(before);

    const doc = await driveDoc({ anyone: false });
    expect(
      data(await w.turnOn(w.organiser, { eventId, url: doc.url, accessToken })),
    ).toMatchObject({ status: "passed", turnedOn: true });
    expect(await doc.anyoneNow()).toBe(true);
    expect((await w.audits()).slice(before).map((e) => e.action)).toEqual([
      "events.turn-on-minutes-sharing",
    ]);
    data(await w.link(w.organiser, { eventId, url: doc.url, accessToken }));
  });
});

// ---- linking, changing, unlinking -------------------------------------------

describe("Linking minutes", () => {
  it("Confirm linking saves the Doc with its Drive date and resource key, writes one audit entry and tells every member in the chapter who can see the event, the linker included, and nobody else", async () => {
    const w = await world();
    const eventId = await w.meeting({ restricted: true });
    const brothers = [await w.brother(), await w.brother()];
    await w.brother({ removedAt: new Date("2027-02-01T00:00:00Z") });
    const doc = await driveDoc({ resourceKey: "0-minutesKey" });
    const before = (await w.audits()).length;

    const linked = data(
      await w.link(w.organiser, {
        eventId,
        url: `${doc.url}?resourcekey=0-minutesKey`,
      }),
    );
    const audience = [w.organiser, w.chair, w.editor, w.setter, ...brothers];
    expect(linked).toEqual({
      name: doc.name,
      notified: audience.length,
      changed: false,
    });

    const [row] = await w.rows();
    expect(row).toMatchObject({
      eventId,
      driveFileId: doc.id,
      resourceKey: "0-minutesKey",
      name: doc.name,
      linkedByMemberId: w.organiser.id,
      unavailableAt: null,
    });
    expect((await w.view(brothers[0]!, eventId))!.modifiedAt).toEqual(
      new Date(EDITED),
    );

    const entries = (await w.audits()).slice(before);
    expect(entries).toHaveLength(1);
    expect(entries[0].action).toBe("events.link-minutes");
    expect(entries[0].actorMemberId).toBe(w.organiser.id);
    expect(entries[0].summary).not.toBe("");

    const notices = await w.notices();
    expect(ids(notices)).toEqual(idsOf(audience));
    for (const notice of notices) {
      expect(notice).toMatchObject({
        kind: "minutes-posted",
        category: "events",
        icon: "file-text",
        href: `/events/${eventId}`,
      });
      expect(sentence(notice.parts)).toBe(
        "Minutes for Chapter meeting on Sun, Mar 14 are posted.",
      );
      expect(bold(notice.parts)).toEqual(["Chapter meeting"]);
    }
  });

  it("Confirm the posted email is sent with its subject to a member who turned it on, and to nobody else", async () => {
    const w = await world();
    const eventId = await w.meeting();
    await w.insert(w.s.notificationChoices, {
      memberId: w.plain.id,
      kind: "minutes",
      channel: "email",
      enabled: true,
    });
    const doc = await driveDoc();
    data(await w.link(w.organiser, { eventId, url: doc.url }));
    expect((await w.emails()).map((e) => e.payload.subject)).toEqual([
      "Minutes are posted: Chapter meeting, Sun, Mar 14",
    ]);
  });

  it("Confirm linking another Doc replaces the first, clears its mark and tells everyone again, each time it changes", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const [first, second] = [await driveDoc(), await driveDoc()];
    await w.linked(eventId, first, w.organiser, {
      unavailableAt: new Date("2027-03-14T12:00:00Z"),
    });
    expect((await w.view(w.plain, eventId))!.unavailable).toBe(true);

    expect(
      data(await w.check(w.manager, { eventId, url: second.url })),
    ).toMatchObject({ status: "passed", replaces: first.name });
    const changed = data(await w.link(w.manager, { eventId, url: second.url }));
    expect(changed).toMatchObject({ name: second.name, changed: true });
    expect(await w.rows()).toHaveLength(1);
    expect(await w.view(w.plain, eventId)).toMatchObject({
      name: second.name,
      url: second.url,
      linkedById: w.manager.id,
      unavailable: false,
    });
    const once = await w.notices("minutes-posted");
    expect(once).toHaveLength(changed.notified);
    expect(ids(once)).toContain(w.manager.id);

    // Back to the first one: a change like any other.
    data(await w.link(w.manager, { eventId, url: first.url }));
    expect(await w.notices("minutes-posted")).toHaveLength(
      changed.notified * 2,
    );
  });

  it("Confirm unlinking takes the minutes off the event, writes one audit entry and tells nobody", async () => {
    const w = await world();
    const eventId = await w.meeting();
    await w.linked(eventId, await driveDoc());
    const before = (await w.audits()).length;
    data(await w.unlink(w.chair, { eventId }));
    expect(await w.rows()).toEqual([]);
    expect(await w.view(w.plain, eventId)).toBeNull();
    const entries = (await w.audits()).slice(before);
    expect(entries.map((e) => e.action)).toEqual(["events.unlink-minutes"]);
    expect(await w.notices()).toEqual([]);
  });
});

// ---- the daily check --------------------------------------------------------

describe("The daily check of minutes", () => {
  it("Confirm a Doc changed in Drive saves its new date and tells everyone who can see the event, once for each change", async () => {
    const w = await world();
    const eventId = await w.meeting({ restricted: true });
    const brother = await w.brother();
    const doc = await driveDoc();
    await w.linked(eventId, doc);
    await w.insert(w.s.notificationChoices, {
      memberId: brother.id,
      kind: "minutes",
      channel: "email",
      enabled: true,
    });
    const audience = [w.organiser, w.chair, w.editor, w.setter, brother];

    await w.morning();
    expect(await w.notices()).toEqual([]);

    await doc.change({ modifiedTime: EDITED_AGAIN });
    await w.morning();
    expect((await w.view(brother, eventId))!.modifiedAt).toEqual(
      new Date(EDITED_AGAIN),
    );
    const notices = await w.notices();
    expect(ids(notices)).toEqual(idsOf(audience));
    for (const notice of notices) {
      expect(notice).toMatchObject({
        kind: "minutes-updated",
        category: "events",
        icon: "file-text",
        href: `/events/${eventId}`,
      });
      expect(sentence(notice.parts)).toBe(
        "Minutes for Chapter meeting on Sun, Mar 14 were updated.",
      );
      expect(bold(notice.parts)).toEqual(["Chapter meeting"]);
    }
    expect((await w.emails()).map((e) => e.payload.subject)).toEqual([
      "Minutes were updated: Chapter meeting, Sun, Mar 14",
    ]);

    await w.morning();
    expect(await w.notices()).toHaveLength(audience.length);

    await doc.change({ modifiedTime: "2027-03-17T09:00:00.000Z" });
    await w.morning();
    expect(await w.notices()).toHaveLength(audience.length * 2);
  });

  it("Confirm minutes with no saved date get one without telling anybody", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const doc = await driveDoc();
    await w.linked(eventId, doc, w.organiser, { fileModifiedAt: null });
    await w.morning();
    expect((await w.view(w.plain, eventId))!.modifiedAt).toEqual(
      new Date(EDITED),
    );
    expect(await w.notices()).toEqual([]);
  });

  it("Confirm a Doc that stops opening is marked and only whoever linked it is told, once, and the mark goes when it opens again", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const doc = await driveDoc();
    await w.linked(eventId, doc, w.chair);
    await doc.change({ trashed: true });

    await w.morning();
    await w.morning();
    expect((await w.view(w.plain, eventId))!.unavailable).toBe(true);
    const notices = await w.notices();
    expect(notices.map((n) => [n.kind, n.memberId])).toEqual([
      ["file-stopped-opening", w.chair.id],
    ]);

    await doc.change({ trashed: false });
    await w.morning();
    expect((await w.view(w.plain, eventId))!.unavailable).toBe(false);
    expect((await w.rows())[0].unavailableAt).toBeNull();
    expect(await w.notices()).toHaveLength(1);
  });

  it("Confirm once whoever linked it has left the chapter, those who manage shared files and can see the event are told instead", async () => {
    const w = await world();
    const eventId = await w.meeting({ restricted: true });
    const seeing = await w.grantedOnly("manage-shared-files");
    await w.insert(w.s.eventChairs, { eventId, memberId: seeing.id });
    const leaver = await w.member({
      removedAt: new Date("2027-03-14T00:00:00Z"),
    });
    const doc = await driveDoc();
    await w.linked(eventId, doc, leaver);
    await doc.change({ trashed: true });
    await w.morning();
    // w.manager manages shared files too, but can't see this meeting.
    expect((await w.notices()).map((n) => n.memberId)).toEqual([seeing.id]);
  });

  it("Confirm the notice that a Doc stopped opening names it in bold, says to fix its sharing or change the minutes, opens the event's page and is emailed with its name", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const doc = await driveDoc();
    await w.linked(eventId, doc, w.chair);
    await doc.change({ trashed: true });
    await w.morning();

    const notices = await w.notices();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      memberId: w.chair.id,
      kind: "file-stopped-opening",
      icon: "circle-alert",
      href: `/events/${eventId}`,
    });
    expect(sentence(notices[0].parts)).toBe(
      `${doc.name} stopped opening. Fix its sharing in Drive, or change the minutes.`,
    );
    expect(bold(notices[0].parts)).toEqual([doc.name]);
    expect((await w.emails()).map((e) => e.payload.subject)).toEqual([
      `${doc.name} stopped opening`,
    ]);
  });

  it("Confirm when whoever linked it is still in the chapter but can no longer link that event's minutes, those who manage shared files and can see the event are told instead", async () => {
    const w = await world();
    const { eventChairs, grants } = w.s;
    /** Marks one meeting's Doc as stopped opening and answers who was told. */
    const toldAbout = async (eventId: string, linker: Person) => {
      const doc = await driveDoc();
      await w.linked(eventId, doc, linker);
      await doc.change({ trashed: true });
      await w.morning();
      return (await w.notices("file-stopped-opening"))
        .filter((n) => n.href === `/events/${eventId}`)
        .map((n) => n.memberId)
        .sort();
    };

    // No longer a chair of the event, which they can still see.
    const unchaired = await w.meeting();
    await w.db.delete(eventChairs).where(eq(eventChairs.eventId, unchaired));
    expect(await toldAbout(unchaired, w.chair)).toEqual([w.manager.id]);

    // No longer someone who manages shared files.
    const former = await w.grantedOnly("manage-shared-files");
    await w.db.delete(grants).where(eq(grants.memberId, former.id));
    expect(await toldAbout(await w.meeting(), former)).toEqual([w.manager.id]);

    // Still manages shared files, but the meeting isn't for them.
    const restricted = await w.meeting({ restricted: true });
    const seeing = await w.brother();
    const role = await w.insert(w.s.roles, { name: "Minutes files" });
    await w.insert(w.s.rolePermissions, {
      roleId: role.id,
      permission: "manage-shared-files",
    });
    await w.insert(grants, {
      roleId: role.id,
      termId: w.term.id,
      memberId: seeing.id,
    });
    expect(await toldAbout(restricted, w.manager)).toEqual([seeing.id]);
  });

  it("Confirm Google not answering changes nothing and tells nobody", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const doc = await driveDoc();
    await w.linked(eventId, doc);
    await doc.change({ modifiedTime: EDITED_AGAIN, trashed: true });
    await doc.silent(true);
    await w.morning();
    const [row] = await w.rows();
    expect(row.unavailableAt).toBeNull();
    expect(row.fileModifiedAt).toEqual(new Date(EDITED));
    expect(await w.notices()).toEqual([]);

    // The next morning it answers, and the change is found.
    await doc.silent(false);
    await doc.change({ trashed: false });
    await w.morning();
    expect(await w.notices("minutes-updated")).not.toEqual([]);
  });

  it("Confirm minutes are checked while the shared files switch is off, and left alone while the minutes switch is off though shared files are still checked", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const doc = await driveDoc();
    await w.linked(eventId, doc);
    const shared = await driveDoc({ trashed: true });
    await w.insert(w.s.sharedFiles, {
      key: shared.id,
      url: shared.url,
      name: shared.name,
      title: shared.name,
      kind: "doc",
      site: "docs.google.com",
      driveFileId: shared.id,
      slug: "shared-doc",
      addedByMemberId: w.plain.id,
    });
    await doc.change({ modifiedTime: EDITED_AGAIN });

    await w.setSwitch("shared-files", "everyone");
    await w.setSwitch("minutes", "off");
    await w.morning();
    expect((await w.rows())[0].fileModifiedAt).toEqual(new Date(EDITED));
    expect((await w.rows())[0].checkedAt).toBeNull();
    expect(await w.notices("minutes-updated")).toEqual([]);
    const [file] = await w.db.select().from(w.s.sharedFiles);
    expect(file.unavailableAt).not.toBeNull();

    await w.setSwitch("shared-files", "off");
    await w.setSwitch("minutes", "everyone");
    await w.morning();
    expect((await w.rows())[0].fileModifiedAt).toEqual(new Date(EDITED_AGAIN));
    expect(await w.notices("minutes-updated")).not.toEqual([]);
  });
});

// ---- the switch -------------------------------------------------------------

describe("The minutes feature switch", () => {
  it("Confirm while it's off there are no minutes to see and every action answers not found, even for an admin", async () => {
    const w = await world("off");
    const eventId = await w.meeting();
    const doc = await driveDoc();
    await w.linked(eventId, doc);
    const admin = await w.member();
    await w.insert(w.s.admins, { memberId: admin.id });
    expect(await w.view(admin, eventId)).toBeNull();
    const input = { eventId, url: doc.url };
    for (const r of [
      await w.check(admin, input),
      await w.turnOn(admin, {
        ...input,
        accessToken: pickerToken("a@example.org"),
      }),
      await w.link(admin, input),
      await w.unlink(admin, { eventId }),
    ]) {
      expect(r).toEqual({ ok: false, error: "not-found" });
    }
    expect(await w.rows()).toHaveLength(1);

    await w.setSwitch("minutes", "everyone");
    expect(await w.view(admin, eventId)).toMatchObject({ name: doc.name });
  });

  it("Confirm while it's on for some members only, the others see no minutes and are answered not found", async () => {
    const w = await world("some");
    const eventId = await w.meeting();
    await w.linked(eventId, await driveDoc());
    await w.insert(w.s.featureSwitchAudience, {
      switchName: "minutes",
      memberId: w.organiser.id,
    });
    (await load("server/features/check.ts")).clearSwitchCache();
    expect(await w.view(w.organiser, eventId)).not.toBeNull();
    expect(await w.view(w.chair, eventId)).toBeNull();
    expect((await w.unlink(w.chair, { eventId })).error).toBe("not-found");
  });

  it("Confirm Notification settings lists the minutes row only while the switch is on", async () => {
    const w = await world("off");
    const { shownKinds } = await load("server/notifications/preferences.ts");
    const shown = async () =>
      shownKinds(w.db, await w.access(w.plain)) as Promise<string[]>;
    expect(await shown()).not.toContain("minutes");
    await w.setSwitch("minutes", "everyone");
    expect(await shown()).toContain("minutes");
  });

  it("Confirm someone who doesn't manage shared files gets the 'A file you shared stopped opening' setting, and can turn it off, only while minutes they linked are on an event and minutes are on", async () => {
    const w = await world();
    const { shownKinds } = await load("server/notifications/preferences.ts");
    const shown = async (who: Person) =>
      shownKinds(w.db, await w.access(who)) as Promise<string[]>;
    const eventId = await w.meeting();
    const doc = await driveDoc();
    expect(await shown(w.chair)).not.toContain("file-broken");
    expect(await shown(w.manager)).toContain("file-broken");

    data(await w.link(w.chair, { eventId, url: doc.url }));
    expect(await shown(w.chair)).toContain("file-broken");
    expect(await shown(w.organiser)).not.toContain("file-broken");

    await w.setSwitch("minutes", "off");
    expect(await shown(w.chair)).not.toContain("file-broken");
    expect(await shown(w.manager)).toContain("file-broken");
    await w.setSwitch("minutes", "everyone");

    const { setNotificationChoice } = await load(
      "server/actions/notification-settings.ts",
    );
    data(
      await setNotificationChoice(w.db, w.chair, {
        kind: "file-broken",
        channel: "email",
        on: false,
      }),
    );
    await doc.change({ trashed: true });
    await w.morning();
    expect(await w.notices("file-stopped-opening")).toHaveLength(1);
    expect(await w.emails()).toEqual([]);

    data(await w.unlink(w.chair, { eventId }));
    expect(await shown(w.chair)).not.toContain("file-broken");
  });
});

describe("Minutes with switches forced on except the named ones", () => {
  it("Confirm nobody hears of the minutes of an event everyone can see while minutes or events is left out, and everyone does while every switch is on", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const { getEvent } = await load("server/events.ts");
    const { whoHearsOfMinutes } = await load("server/event-minutes.ts");
    const event = await getEvent(w.db, eventId);
    const everyone = ((await w.db.select().from(w.s.members)) as any[])
      .map((m) => m.id as string)
      .sort();
    expect(everyone).toContain(w.plain.id);

    for (const left of ["minutes", "events"]) {
      process.env.APP_SWITCHES = `on except ${left}`;
      expect(await whoHearsOfMinutes(w.db, event), left).toEqual([]);
    }
    process.env.APP_SWITCHES = "on";
    expect((await whoHearsOfMinutes(w.db, event)).sort()).toEqual(everyone);
  });
});

// ---- the events switch ------------------------------------------------------

/** Turns the events switch to "some", on for these members only. */
async function eventsOnFor(
  w: Awaited<ReturnType<typeof world>>,
  people: Person[],
) {
  for (const p of people) {
    await w.insert(w.s.featureSwitchAudience, {
      switchName: "events",
      memberId: p.id,
    });
  }
  // Also forgets the cached switch list, so the members above count.
  await w.setSwitch("events", "some");
}

describe("Minutes and the events switch", () => {
  for (const restricted of [false, true]) {
    const which = restricted
      ? "an event for one account type"
      : "an event everyone can see";
    it(`Confirm with events on for some members only, minutes linked or changed on ${which} are counted and told to members with events on and nobody else`, async () => {
      const w = await world();
      const eventId = await w.meeting({ restricted });
      const [seer, blind] = [await w.brother(), await w.brother()];
      // The manager is no brother, so sees only the event that's for everyone.
      const audience = restricted
        ? [w.organiser, w.chair, seer]
        : [w.organiser, w.chair, w.manager, seer];
      await eventsOnFor(w, [w.organiser, w.chair, w.manager, seer]);
      const doc = await driveDoc();

      expect(
        data(await w.check(w.organiser, { eventId, url: doc.url })).notifies,
      ).toBe(audience.length);
      expect(
        data(await w.link(w.organiser, { eventId, url: doc.url })).notified,
      ).toBe(audience.length);
      expect(ids(await w.notices("minutes-posted"))).toEqual(idsOf(audience));
      expect(await w.view(blind, eventId)).toBeNull();

      await doc.change({ modifiedTime: EDITED_AGAIN });
      await w.morning();
      expect(ids(await w.notices("minutes-updated"))).toEqual(idsOf(audience));
    });
  }

  it("Confirm members without events see no minutes and get not found from every action, on an event everyone can see, though they could link them otherwise", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const doc = await driveDoc();
    await w.linked(eventId, doc);
    await eventsOnFor(w, [w.organiser]);
    expect(await w.view(w.organiser, eventId)).not.toBeNull();
    for (const who of [w.plain, w.chair, w.editor, w.manager]) {
      expect(await w.view(who, eventId)).toBeNull();
      const input = { eventId, url: doc.url };
      for (const r of [
        await w.check(who, input),
        await w.turnOn(who, {
          ...input,
          accessToken: pickerToken("a@example.org"),
        }),
        await w.link(who, input),
        await w.unlink(who, { eventId }),
      ]) {
        expect(r).toEqual({ ok: false, error: "not-found" });
      }
    }
    expect(await w.rows()).toHaveLength(1);
  });

  it("Confirm a Doc that stops opening is told only to someone with events on: whoever linked it, or else those who manage shared files and have events", async () => {
    const w = await world();
    const [kept, lost] = [await w.meeting(), await w.meeting()];
    const linker = await w.grantedOnly("manage-shared-files");
    const blindManager = await w.grantedOnly("manage-shared-files");
    const [first, second] = [await driveDoc(), await driveDoc()];
    await w.linked(kept, first, w.chair);
    await w.linked(lost, second, linker);
    await eventsOnFor(w, [w.chair, w.manager]);
    await first.change({ trashed: true });
    await second.change({ trashed: true });
    await w.morning();

    const told = (await w.notices("file-stopped-opening"))
      .map((n) => [n.href, n.memberId])
      .sort();
    expect(told).toEqual(
      [
        [`/events/${kept}`, w.chair.id],
        [`/events/${lost}`, w.manager.id],
      ].sort(),
    );
    expect(told.flat()).not.toContain(blindManager.id);
  });

  it("Confirm while events are off and minutes on, nothing is seen, every action answers not found even for an admin, the daily check leaves minutes alone and their settings rows don't show", async () => {
    const w = await world();
    const eventId = await w.meeting();
    const doc = await driveDoc();
    await w.linked(eventId, doc, w.chair);
    const admin = await w.member();
    await w.insert(w.s.admins, { memberId: admin.id });
    await w.setSwitch("events", "off");

    expect(await w.view(admin, eventId)).toBeNull();
    const input = { eventId, url: doc.url };
    for (const r of [
      await w.check(admin, input),
      await w.turnOn(admin, {
        ...input,
        accessToken: pickerToken("a@example.org"),
      }),
      await w.link(admin, input),
      await w.unlink(admin, { eventId }),
    ]) {
      expect(r).toEqual({ ok: false, error: "not-found" });
    }

    await doc.change({ modifiedTime: EDITED_AGAIN });
    await w.morning();
    await doc.change({ trashed: true });
    await w.morning();
    const [row] = await w.rows();
    expect(row).toMatchObject({
      fileModifiedAt: new Date(EDITED),
      unavailableAt: null,
      checkedAt: null,
    });
    expect(await w.notices()).toEqual([]);

    const { shownKinds } = await load("server/notifications/preferences.ts");
    const shown = (await shownKinds(w.db, await w.access(w.chair))) as string[];
    expect(shown).not.toContain("minutes");
    expect(shown).not.toContain("file-broken");
  });

  it("Confirm when the event's audience is narrowed while Google is being asked about the Doc, only the new audience is told", async () => {
    const w = await world();
    const { events } = w.s;
    const brother = await w.brother();
    const [other] = await w.db
      .select({ whoCanSee: events.whoCanSee })
      .from(events)
      .where(eq(events.id, await w.meeting({ restricted: true })));
    const eventId = await w.meeting();
    const doc = await driveDoc();

    // PGlite has one connection, so while the action holds a transaction the
    // change has to be written through it.
    let tx: any = null;
    const db = Object.create(w.db);
    db.transaction = (work: (t: unknown) => unknown) =>
      w.db.transaction(async (t: unknown) => {
        tx = t;
        try {
          return await work(t);
        } finally {
          tx = null;
        }
      });
    let narrowed = false;
    const real = globalThis.fetch;
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!narrowed && url.includes(`/drive/v3/files/${doc.id}`)) {
          narrowed = true;
          await (tx ?? w.db)
            .update(events)
            .set({ whoCanSee: other.whoCanSee })
            .where(eq(events.id, eventId));
        }
        return real(input, init);
      });
    try {
      const { linkMinutes } = await load("server/actions/event-minutes.ts");
      data(await linkMinutes(db, w.organiser, { eventId, url: doc.url }));
    } finally {
      spy.mockRestore();
    }

    expect(narrowed).toBe(true);
    expect(ids(await w.notices("minutes-posted"))).toEqual(
      idsOf([w.organiser, w.chair, w.editor, w.setter, brother]),
    );
  });
});
