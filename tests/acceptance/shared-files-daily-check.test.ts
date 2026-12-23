// Acceptance tests for the daily check of shared files: each morning HQ asks
// whether every shared file still opens for anyone, marks the ones that don't,
// tells whoever added them, and takes the mark off again when they're back.
// Vitest + PGlite, the example web (link-test-pages.ts) and a small fake Google
// Drive started here; nothing reaches Google. The mark itself is shown by the
// Shared files screens, which their own end-to-end tests cover.
//
// The interface these tests build to:
//   server/shared-files/daily-check.ts
//     checkSharedFiles(errors: ErrorClient): DailyTask
//   A Drive file is asked of GET /drive/v3/files/{id} with GOOGLE_API_KEY as
//   `key` and its saved resource key in X-Goog-Drive-Resource-Keys as
//   "<id>/<key>"; any other link is opened through the safe reader.
//   Test seams: APP_TEST_PAGES=1 with LINK_TEST_ADDRESS (hosts ending in .test)
//   and GOOGLE_TEST_URL (drive.google.com, docs.google.com and the Drive API).
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { createFakeQstash, qstashRequest } from "./fake-qstash.ts";
import { startLinkPages, type LinkPages } from "./link-test-pages.ts";
import { acceptInvitation } from "./accept-invitation.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

// ---- a fake Google Drive ----------------------------------------------------

/** What a signed-out visitor to the file's page sees. */
type Visitor = "open" | "sign-in" | "missing";
/** What the Drive API answers: the file, "trashed", a status, or nothing. */
type Api = "file" | "trashed" | "silent" | 403 | 404 | 429 | 500 | 503;
type DriveSetup = { visitor: Visitor; api: Api };
type ApiCall = {
  id: string;
  query: URLSearchParams;
  headers: IncomingHttpHeaders;
};

async function startFakeDrive() {
  const files = new Map<string, DriveSetup>();
  const apiCalls: ApiCall[] = [];
  const requests: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://drive.test");
    requests.push(url.pathname);
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const html = (status: number) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><title>Drive page</title>");
    };

    const api = /^\/drive\/v3\/files\/([\w-]+)$/.exec(url.pathname);
    if (api) {
      const id = api[1]!;
      apiCalls.push({ id, query: url.searchParams, headers: req.headers });
      const answer = files.get(id)?.api ?? 404;
      if (answer === "silent") return;
      if (typeof answer === "number") {
        return json(answer, { error: { code: answer } });
      }
      return json(200, {
        name: "A Drive file",
        mimeType: "application/vnd.google-apps.document",
        createdTime: "2026-09-01T10:00:00.000Z",
        modifiedTime: "2026-12-10T15:30:00.000Z",
        trashed: answer === "trashed",
      });
    }

    const id = /\/d\/([\w-]+)/.exec(url.pathname)?.[1];
    const visitor = (id ? files.get(id)?.visitor : undefined) ?? "missing";
    if (visitor === "open") return html(200);
    if (visitor === "missing") return html(404);
    res.writeHead(302, {
      location: "https://accounts.google.com/ServiceLogin",
    });
    res.end();
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    files,
    apiCalls,
    requests,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

// ---- the chapter ------------------------------------------------------------

let pages: LinkPages;
let drive: Awaited<ReturnType<typeof startFakeDrive>>;
const open: { close: () => Promise<void> }[] = [];
const saved: Record<string, string | undefined> = {};
const ENV = [
  "APP_TEST_PAGES",
  "LINK_TEST_ADDRESS",
  "GOOGLE_TEST_URL",
  "GOOGLE_API_KEY",
  "APP_SWITCHES",
  "BETTER_AUTH_URL",
];

beforeAll(async () => {
  pages = await startLinkPages();
  drive = await startFakeDrive();
});
afterAll(async () => {
  await pages.close();
  await drive.close();
});
beforeEach(() => {
  for (const name of ENV) saved[name] = process.env[name];
  delete process.env.APP_SWITCHES;
  process.env.APP_TEST_PAGES = "1";
  process.env.LINK_TEST_ADDRESS = pages.address;
  process.env.GOOGLE_TEST_URL = drive.url;
  process.env.GOOGLE_API_KEY = "test-api-key";
  process.env.BETTER_AUTH_URL = "https://hq.example.test";
  drive.files.clear();
  drive.apiCalls.length = 0;
  drive.requests.length = 0;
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

type Added = {
  id: string;
  name: string;
  url: string;
  driveFileId: string | null;
};

let counter = 0;

async function world(switchState: "off" | "some" | "everyone" = "everyone") {
  const clock = await load("server/clock.ts");
  let today = new Date("2027-02-10T14:00:00Z");
  clock.pinClock(today);
  const { createTestDb } = await load("tests/support/db.ts");
  const s = await load("server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as any;

  await insert(s.featureSwitches, {
    name: "shared-files",
    state: switchState,
  });
  (await load("server/features/check.ts")).clearSwitchCache();
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });

  const member = async (over: Record<string, unknown> = {}) => {
    const n = ++counter;
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${n}`,
      email: `person${n}@example.test`,
      ...over,
    });
    await acceptInvitation(db, m);
    return m as { id: string; email: string };
  };
  const manager = async (over: Record<string, unknown> = {}) => {
    const m = await member(over);
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    await insert(s.rolePermissions, {
      roleId: role.id,
      permission: "manage-shared-files",
    });
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  const adder = await member();

  const row = async (values: Record<string, unknown>): Promise<Added> =>
    insert(s.sharedFiles, {
      title: values.name,
      addedByMemberId: adder.id,
      ...values,
    });
  /** A shared Drive file, with what Google answers about it. */
  const driveFile = async (
    setup: Partial<DriveSetup> = {},
    over: Record<string, unknown> = {},
  ): Promise<Added> => {
    const n = ++counter;
    const id = `1day${String(n).padStart(4, "0")}abcdefghijklmnop`;
    drive.files.set(id, {
      visitor: setup.visitor ?? "open",
      api: setup.api ?? "file",
    });
    return row({
      key: id,
      url: `https://docs.google.com/document/d/${id}/edit`,
      name: `Drive file ${n}`,
      kind: "doc",
      site: "docs.google.com",
      driveFileId: id,
      ...over,
    });
  };
  /** A shared link outside Drive, at a path of the example web. */
  const link = async (
    path: string,
    over: Record<string, unknown> = {},
  ): Promise<Added> => {
    const n = ++counter;
    const url = `http://news.test${path}?n=${n}`;
    return row({
      key: url,
      url,
      name: `Linked file ${n}`,
      kind: "page",
      site: "news.test",
      ...over,
    });
  };

  const reported: { error: unknown; options: any }[] = [];
  const errors = {
    captureException: (error: unknown, options?: unknown) =>
      void reported.push({ error, options }),
  };
  /** One morning's check. */
  const run = async (): Promise<void> => {
    const { checkSharedFiles } = await load(
      "server/shared-files/daily-check.ts",
    );
    await checkSharedFiles(errors)({ db, qstash: null });
  };
  const nextDay = () => {
    today = new Date(today.getTime() + 86_400_000);
    clock.pinClock(today);
  };

  const file = async (f: Added) =>
    (
      await db.select().from(s.sharedFiles).where(eq(s.sharedFiles.id, f.id))
    )[0] as {
      unavailableAt: Date | null;
      checkedAt: Date | null;
      fileModifiedAt: Date | null;
    };
  const marked = async (f: Added) => (await file(f)).unavailableAt !== null;
  const notices = async () =>
    (await db.select().from(s.notifications)) as any[];
  const emails = async () =>
    ((await db.select().from(s.outbox)) as any[]).filter(
      (o) => o.kind === "notification-email",
    );

  return {
    db,
    client: t.client,
    s,
    adder,
    member,
    manager,
    driveFile,
    link,
    reported,
    run,
    nextDay,
    now: () => today,
    file,
    marked,
    notices,
    emails,
  };
}

const DRIVE_ENDING =
  " stopped opening. Fix its sharing in Drive, or remove it.";
const LINK_ENDING =
  " stopped opening. Ask its owner to share it again, or remove it.";

/** Checks one "stopped opening" notification: what it says and where it goes. */
function expectNotice(notice: any, f: Added, ending: string) {
  expect(notice, f.name).toBeDefined();
  expect(notice.kind).toBe("file-stopped-opening");
  expect(notice.icon).toBe("circle-alert");
  expect(notice.href).toBe("/files?status=gone");
  const [subject, ...rest] = notice.parts as {
    text: string;
    bold?: boolean;
  }[];
  expect(subject).toEqual({ text: f.name, bold: true });
  expect(rest.map((p) => p.text).join("")).toBe(ending);
  expect(rest.some((p) => p.bold)).toBe(false);
}

const noticeFor = (notices: any[], f: Added) =>
  notices.find((n) => n.parts[0].text === f.name);

/** Everything a report to error tracking would carry, as one string. */
function reportText(reported: { error: unknown; options: any }[]): string {
  return reported
    .map(({ error, options }) => {
      const e = error as Error;
      return [
        e.message,
        String(e.cause ?? ""),
        JSON.stringify(e),
        JSON.stringify(options ?? {}),
      ].join("\n");
    })
    .join("\n");
}

// ---- what is asked, and what gets marked --------------------------------------

describe("The daily check of shared files", () => {
  it("Confirm each Drive file is asked of Google with the API key and its saved resource key, and one that's fine is noted as checked", async () => {
    const w = await world();
    const keyed = await w.driveFile({}, { resourceKey: "0-abcDEF" });
    const plain = await w.driveFile();
    await w.run();

    expect(drive.apiCalls.map((c) => c.id).sort()).toEqual(
      [keyed.driveFileId, plain.driveFileId].sort(),
    );
    for (const call of drive.apiCalls) {
      expect(call.query.get("key")).toBe("test-api-key");
      expect(call.headers.authorization).toBeUndefined();
      expect(call.headers["x-goog-drive-resource-keys"]).toBe(
        call.id === keyed.driveFileId
          ? `${keyed.driveFileId}/0-abcDEF`
          : undefined,
      );
    }
    for (const f of [keyed, plain]) {
      const row = await w.file(f);
      expect(row.unavailableAt).toBeNull();
      expect(row.checkedAt?.getTime()).toBe(w.now().getTime());
    }
    expect(await w.notices()).toEqual([]);
    expect(w.reported).toEqual([]);
  });

  it("Confirm a file uploaded from HQ gets the date it last changed in Drive, never an earlier one, and one that was linked keeps its own", async () => {
    const w = await world();
    const older = new Date("2026-11-01T00:00:00.000Z");
    const newer = new Date("2027-01-05T00:00:00.000Z");
    const uploaded = (fileModifiedAt: Date) =>
      w.driveFile({}, { uploaded: true, fileModifiedAt });
    const missed = await uploaded(older);
    const recorded = await uploaded(newer);
    const linked = await w.driveFile({}, { fileModifiedAt: older });
    const gone = await w.driveFile(
      { api: "trashed" },
      { uploaded: true, fileModifiedAt: older },
    );
    await w.run();

    // The day the fake Drive says each file changed.
    expect((await w.file(missed)).fileModifiedAt).toEqual(
      new Date("2026-12-10T15:30:00.000Z"),
    );
    expect((await w.file(recorded)).fileModifiedAt).toEqual(newer);
    expect((await w.file(linked)).fileModifiedAt).toEqual(older);
    expect((await w.file(gone)).fileModifiedAt).toEqual(older);
  });

  it("Confirm a Drive file Google says is not found or in the trash is marked, and whoever added it is notified in HQ and by email", async () => {
    const w = await world();
    const gone = await w.driveFile({ visitor: "sign-in", api: 404 });
    // In the trash it can still open for a while, but it's on its way out.
    const trashed = await w.driveFile({ visitor: "open", api: "trashed" });
    const fine = await w.driveFile();
    await w.run();

    for (const f of [gone, trashed]) {
      const row = await w.file(f);
      expect(row.unavailableAt?.getTime(), f.name).toBe(w.now().getTime());
      expect(row.checkedAt?.getTime(), f.name).toBe(w.now().getTime());
    }
    expect(await w.marked(fine)).toBe(false);

    const notices = await w.notices();
    expect(notices).toHaveLength(2);
    for (const f of [gone, trashed]) {
      const notice = noticeFor(notices, f);
      expectNotice(notice, f, DRIVE_ENDING);
      expect(notice.memberId).toBe(w.adder.id);
    }
    expect((await w.emails()).map((e) => e.payload.subject).sort()).toEqual(
      [gone, trashed].map((f) => `${f.name} stopped opening`).sort(),
    );
    expect(w.reported).toEqual([]);
  });

  it("Confirm a link outside Drive that asks people to sign in or is gone is marked, and the notification says to ask its owner", async () => {
    const w = await world();
    const broken: Added[] = [];
    for (const path of [
      "/to-login",
      "/status/401",
      "/status/403",
      "/status/404",
      "/status/410",
    ]) {
      broken.push(await w.link(path));
    }
    const fine = await w.link("/article");
    await w.run();

    const notices = await w.notices();
    expect(notices).toHaveLength(broken.length);
    for (const f of broken) {
      expect(await w.marked(f), f.url).toBe(true);
      expect((await w.file(f)).checkedAt, f.url).not.toBeNull();
      const notice = noticeFor(notices, f);
      expectNotice(notice, f, LINK_ENDING);
      expect(notice.memberId).toBe(w.adder.id);
    }
    expect(await w.marked(fine)).toBe(false);
    expect((await w.file(fine)).checkedAt).not.toBeNull();
    expect(pages.hits("news.test/article")).toBeGreaterThan(0);
    expect(drive.apiCalls).toEqual([]);
  });

  it("Confirm a link whose site doesn't answer or has a server error is left as it was, without an error report", async () => {
    const w = await world();
    const before = new Date("2027-02-01T14:00:00Z");
    const silent = await w.link("/slow");
    const failing = await w.link("/status/503");
    const stillGone = await w.link("/status/500", {
      unavailableAt: before,
      checkedAt: before,
    });
    await w.run();

    for (const f of [silent, failing]) {
      expect(await w.file(f)).toMatchObject({
        unavailableAt: null,
        checkedAt: null,
      });
    }
    const row = await w.file(stillGone);
    expect(row.unavailableAt?.getTime()).toBe(before.getTime());
    expect(row.checkedAt?.getTime()).toBe(before.getTime());
    expect(await w.notices()).toEqual([]);
    // Another site being down is not HQ's error.
    expect(w.reported).toEqual([]);
  }, 30_000);

  it("Confirm a Drive file Google says is not found, though its page still opens for anyone, is not marked and is reported as an error", async () => {
    const w = await world();
    // A key that can't see files answers "not found" too: the two contradict.
    const f = await w.driveFile({ visitor: "open", api: 404 });
    await w.run();

    expect(await w.file(f)).toMatchObject({
      unavailableAt: null,
      checkedAt: null,
    });
    expect(await w.notices()).toEqual([]);
    expect(w.reported).toHaveLength(1);
    expect(w.reported[0]!.options?.properties?.source).toBe("daily-sweep");
    expect(reportText(w.reported)).not.toContain(f.driveFileId);
    expect(reportText(w.reported)).not.toContain(f.name);
  });

  it("Confirm while Google is down no Drive file is marked or cleared, one error with nothing private is reported, and other links are still checked", async () => {
    const w = await world();
    const before = new Date("2027-02-01T14:00:00Z");
    const files: Added[] = [];
    for (const api of [500, 503, 403, 429, "silent"] as const) {
      // The page says it's gone, but only Google's own answer counts here.
      files.push(
        await w.driveFile(
          { visitor: "missing", api },
          { resourceKey: `0-secret${api}` },
        ),
      );
    }
    const stillGone = await w.driveFile(
      { api: 500 },
      { unavailableAt: before, checkedAt: before },
    );
    const link = await w.link("/status/404");

    // Throwing would make the whole morning's work run again.
    await expect(w.run()).resolves.toBeUndefined();

    for (const f of files) {
      expect(await w.file(f), f.name).toMatchObject({
        unavailableAt: null,
        checkedAt: null,
      });
    }
    const row = await w.file(stillGone);
    expect(row.unavailableAt?.getTime()).toBe(before.getTime());
    expect(row.checkedAt?.getTime()).toBe(before.getTime());
    expect(await w.marked(link)).toBe(true);
    expect(await w.notices()).toHaveLength(1);

    expect(w.reported).toHaveLength(1);
    expect(w.reported[0]!.options?.properties?.source).toBe("daily-sweep");
    const sent = reportText(w.reported);
    for (const f of [...files, stillGone]) {
      expect(sent).not.toContain(f.name);
      expect(sent).not.toContain(f.driveFileId);
    }
    for (const secret of [
      "test-api-key",
      "0-secret",
      "docs.google.com",
      "googleapis.com",
      drive.url,
      w.adder.email,
    ]) {
      expect(sent).not.toContain(secret);
    }
  }, 30_000);

  it("Confirm without an API key no Drive file is asked about or marked, one error is reported, and other links are still checked", async () => {
    delete process.env.GOOGLE_API_KEY;
    const w = await world();
    const first = await w.driveFile({ visitor: "missing", api: 404 });
    const second = await w.driveFile({ visitor: "sign-in", api: "trashed" });
    const link = await w.link("/status/410");

    await expect(w.run()).resolves.toBeUndefined();

    for (const f of [first, second]) {
      expect(await w.file(f)).toMatchObject({
        unavailableAt: null,
        checkedAt: null,
      });
    }
    expect(drive.apiCalls).toEqual([]);
    expect(await w.marked(link)).toBe(true);
    expect(w.reported).toHaveLength(1);
    expect(w.reported[0]!.options?.properties?.source).toBe("daily-sweep");
    expect(reportText(w.reported)).not.toContain(first.name);
  });

  it("Confirm a marked file that opens again has its mark removed, and nobody is notified", async () => {
    const w = await world();
    const before = new Date("2027-02-01T14:00:00Z");
    const gone = { unavailableAt: before, checkedAt: before };
    const driveBack = await w.driveFile({}, gone);
    const linkBack = await w.link("/article", gone);
    await w.run();

    for (const f of [driveBack, linkBack]) {
      const row = await w.file(f);
      expect(row.unavailableAt, f.name).toBeNull();
      expect(row.checkedAt?.getTime(), f.name).toBe(w.now().getTime());
    }
    expect(await w.notices()).toEqual([]);
    expect(await w.emails()).toEqual([]);
  });

  it("Confirm a file is announced once when it stops opening, not again while it stays marked, and again if it breaks after coming back", async () => {
    const w = await world();
    const f = await w.driveFile({ visitor: "sign-in", api: 404 });
    await w.run();
    const markedAt = (await w.file(f)).unavailableAt!.getTime();
    // The same morning's sweep run a second time.
    await w.run();
    w.nextDay();
    await w.run();

    expect(await w.notices()).toHaveLength(1);
    expect(await w.emails()).toHaveLength(1);
    const row = await w.file(f);
    expect(row.unavailableAt?.getTime()).toBe(markedAt);
    expect(row.checkedAt?.getTime()).toBe(w.now().getTime());

    drive.files.set(f.driveFileId!, { visitor: "open", api: "file" });
    w.nextDay();
    await w.run();
    expect(await w.marked(f)).toBe(false);
    expect(await w.notices()).toHaveLength(1);

    drive.files.set(f.driveFileId!, { visitor: "sign-in", api: 404 });
    w.nextDay();
    await w.run();
    expect(await w.marked(f)).toBe(true);
    expect(await w.notices()).toHaveLength(2);
    expect(await w.emails()).toHaveLength(2);
  });

  it("Confirm when whoever added the file has left the chapter, everyone who can manage shared files is notified instead", async () => {
    const w = await world();
    const first = await w.manager();
    const second = await w.manager();
    await w.manager({ removedAt: new Date("2027-01-20T12:00:00Z") });
    await w.member();
    await w.db
      .update(w.s.members)
      .set({ removedAt: new Date("2027-02-01T12:00:00Z") })
      .where(eq(w.s.members.id, w.adder.id));
    const f = await w.driveFile({ visitor: "sign-in", api: 404 });
    await w.run();
    await w.run();

    const notices = await w.notices();
    expect(notices.map((n) => n.memberId).sort()).toEqual(
      [first.id, second.id].sort(),
    );
    for (const notice of notices) expectNotice(notice, f, DRIVE_ENDING);
    expect((await w.emails()).map((e) => e.payload.subject)).toEqual([
      `${f.name} stopped opening`,
      `${f.name} stopped opening`,
    ]);
  });

  it("Confirm with Shared files switched off for everyone, nothing is asked, marked or notified", async () => {
    const w = await world("off");
    const before = new Date("2027-02-01T14:00:00Z");
    const broken = await w.driveFile({ visitor: "sign-in", api: 404 });
    const back = await w.driveFile({}, { unavailableAt: before });
    const link = await w.link("/status/404");
    const hits = pages.hits("news.test/status/404");
    await w.run();

    expect(drive.requests).toEqual([]);
    expect(pages.hits("news.test/status/404")).toBe(hits);
    expect(await w.marked(broken)).toBe(false);
    expect(await w.marked(link)).toBe(false);
    expect((await w.file(back)).unavailableAt?.getTime()).toBe(
      before.getTime(),
    );
    expect(await w.notices()).toEqual([]);
    expect(w.reported).toEqual([]);
  });

  it("Confirm the check runs while Shared files is on for some people only", async () => {
    const w = await world("some");
    const f = await w.driveFile({ visitor: "sign-in", api: 404 });
    await w.run();
    expect(await w.marked(f)).toBe(true);
    expect(await w.notices()).toHaveLength(1);
  });

  it("Confirm one file that can't be saved doesn't stop the others being checked", async () => {
    const w = await world();
    const before = await w.driveFile({ visitor: "sign-in", api: 404 });
    const stuck = await w.driveFile(
      { visitor: "sign-in", api: 404 },
      { name: "Stuck file" },
    );
    const after = await w.driveFile({ visitor: "sign-in", api: 404 });
    const link = await w.link("/status/404");
    // The database refuses every change to this one file.
    await w.client.exec(`
      create function refuse_change() returns trigger language plpgsql as
        $$ begin raise exception 'refused'; end $$;
      create trigger refuse_stuck before update on shared_files
        for each row when (old.name = 'Stuck file')
        execute function refuse_change();
    `);

    // It may still fail at the end, so that the sweep is tried again.
    await w.run().catch((error: unknown) => {
      if ((error as { code?: string }).code === "ERR_MODULE_NOT_FOUND") {
        throw error;
      }
    });

    for (const f of [before, after, link]) {
      expect(await w.marked(f), f.name).toBe(true);
    }
    expect(await w.marked(stuck)).toBe(false);
    const notices = await w.notices();
    for (const f of [before, after, link]) {
      expect(noticeFor(notices, f), f.name).toBeDefined();
    }
  });

  it("Confirm the daily sweep checks the shared files", async () => {
    const w = await world();
    const f = await w.driveFile({ visitor: "sign-in", api: 404 });
    const { handleSweep } = await load("server/jobs/routes.ts");
    const { handlers, dailyTasks } = await load("server/jobs/handlers.ts");
    await handleSweep(qstashRequest("/api/jobs/sweep"), {
      db: w.db,
      qstash: createFakeQstash(),
      handlers,
      tasks: dailyTasks,
    });
    expect(await w.marked(f)).toBe(true);
    const notices = (await w.notices()).filter(
      (n) => n.kind === "file-stopped-opening",
    );
    expect(notices).toHaveLength(1);
  });
});
