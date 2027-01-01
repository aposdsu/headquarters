// Acceptance tests for uploading a shared file from HQ, server side: who may, what
// HQ asks Google for, what it saves, and what it refuses to touch. Vitest + PGlite,
// with a real HTTP server for Google (fake-google-server.ts, on a free port). The
// test plays the browser: it sends the bytes to the session address itself. The
// screens are in shared-files-upload.alone.spec.ts (Playwright).
//
// The interface these tests build to (written before any code):
//   server/google/accounts.ts   GOOGLE_ACCOUNTS.files = { label: "Files account",
//     scopes: [".../auth/drive.file"] }; its address and token are the server's
//     GOOGLE_FILES_ACCOUNT setting
//   server/google/status.ts     loadGoogleStatus(db) also answers `files`
//   server/google/warning.ts    googleWarning(await loadGoogleStatus(db)) covers it
//   chapter setting `sharedFileUploadFolderId` (string or null): the folder uploads go in
//   server/actions/shared-files.ts   (permission "manage-shared-files", feature "shared-files")
//     startSharedFileUpload(db, actor, { name, size, contentType })
//       data: { status: "ready", sessionUrl } | { status: "not-set-up" } | { status: "not-working" }
//       | { status: "google-unavailable" } | { status: "reconnect" } | { status: "folder-gone" }
//       | { status: "drive-full" } | { status: "shared-drive-full" } | { status: "too-fast" }
//       | { status: "not-allowed" } | { status: "cant-share" } | { status: "cant-change" }
//     finishSharedFileUpload(db, actor, { driveFileId, name, folderId? })
//       data: { status: "added", id, name }, or any status of startSharedFileUpload's but "ready";
//       a Drive file HQ's files account didn't put in the upload folder is error "not-found"
//     cancelSharedFileUpload(db, actor, { sessionUrl, driveFileId? })
//       gives the session up, and moves the file it made, if it was finished, to Drive's trash. A
//       session address that isn't Google's upload address is error "invalid-input", and nothing is sent to it.
//       A file that is or ever was in the list is never trashed, whatever session is given up. A new
//       version that had already reached Drive is recorded as finishSharedFileVersion does, and answers
//       as it does ("updated")
//     newSharedFileVersion(db, actor, { fileId, name, size, contentType })     starts a new version;
//       `name` is the chosen file's, for its kind. Data as startSharedFileUpload's. A file that's gone from
//       Drive, or in its trash, is error "not-found" before any session starts; one in another folder is fine
//     finishSharedFileVersion(db, actor, { fileId })     reads the file's new date once the bytes are in
//       data: { status: "updated", id, name }, or any status of startSharedFileUpload's but "ready"
//     "not-set-up": only when the files account isn't set up or no folder was ever chosen.
//     "not-working": the key or a setting HQ needs is missing or wrong.
//     "reconnect": Google ended the account's access, it lacks a permission, or Google answers 401.
//     "folder-gone": the chosen folder can't be used (403 or 404 when starting a new file).
//     "drive-full", "shared-drive-full": Google's 403 for a full Drive or a full shared drive.
//     "too-fast": uploading or sharing too often just now (Google's 403 for a rate limit, or 429).
//     "not-allowed": Google Workspace doesn't let the app use Drive at all.
//     "cant-share": Google refuses for good to let anyone open the uploaded file.
//     "cant-change": Google won't let HQ change the file a new version is for.
//     "google-unavailable": Google answered 5xx or not at all. A kind or size HQ doesn't take is
//     "invalid-input", under `contentType` or `size`.
//   server/actions/upload-settings.ts
//     chooseSharedFileUploadFolder(db, { folderId })    (defineSystemAction) saves the folder the system admin
//       picked, once HQ's files account can read it and it is a folder; otherwise it answers not ok
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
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
import {
  DRIVE_FILE_SCOPE,
  MB,
  fakeDrive,
  sha256,
  startFakeGoogle,
} from "./fake-drive-uploads.ts";
import { accountSetting, setAccess } from "../support/google-accounts.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const HQ = "http://hq.example.test";
let google: Awaited<ReturnType<typeof startFakeGoogle>>;
let drive: ReturnType<typeof fakeDrive>;
beforeAll(async () => {
  google = await startFakeGoogle();
  drive = fakeDrive(google.url);
});
afterAll(async () => {
  await google.close();
});

const open: { close: () => Promise<void> }[] = [];
beforeEach(() => {
  vi.stubEnv("APP_SWITCHES", "");
  vi.stubEnv("APP_TEST_PAGES", "1");
  vi.stubEnv("GOOGLE_TEST_URL", google.url);
  vi.stubEnv("BETTER_AUTH_URL", HQ);
  vi.stubEnv("GOOGLE_API_KEY", "e2e-api-key");
  vi.stubEnv("GOOGLE_INTERNAL_CLIENT_ID", "e2e-internal-client");
  vi.stubEnv("GOOGLE_INTERNAL_CLIENT_SECRET", "e2e-internal-secret");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  while (open.length) await open.pop()!.close();
});

const NOBODY = "00000000-0000-4000-8000-000000000000";
const PDF = "application/pdf";
const bytes = (size: number, fill = 7) => new Uint8Array(size).fill(fill);

/** Sends the bytes as the browser does: straight to the address HQ handed over. */
async function sendTo(sessionUrl: string, content: Uint8Array) {
  const response = await fetch(sessionUrl, {
    method: "PUT",
    headers: {
      "Content-Range": `bytes 0-${content.length - 1}/${content.length}`,
    },
    body: content as BodyInit,
  });
  return {
    status: response.status,
    file: response.ok ? ((await response.json()) as { id: string }) : null,
  };
}

/** A chapter with an officer, two members, and uploads set up unless told otherwise. */
async function world({ setUp = true } = {}) {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { eq } = await load("drizzle-orm");
  const tokens = await load("@root/server/google/tokens.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const mark = randomUUID().slice(0, 8);
  const filesEmail = `files-${mark}@example.test`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const term = await insert(s.terms, {
    name: "This term",
    startsOn: day(-90),
    endsOn: day(90),
    isCurrent: true,
  });
  let n = 0;
  const member = async () => {
    n += 1;
    return insert(s.members, {
      firstName: "Test",
      lastName: `Person${n}`,
      email: `person${n}@example.test`,
    });
  };
  const officer = await member();
  const role = await insert(s.roles, { name: "Files" });
  await insert(s.rolePermissions, {
    roleId: role.id,
    permission: "manage-shared-files",
  });
  await insert(s.grants, {
    roleId: role.id,
    termId: term.id,
    memberId: officer.id,
  });
  const plain = await member();
  const other = await member();
  const { clearSwitchCache } = await load("@root/server/features/check.ts");
  await insert(s.featureSwitches, { name: "shared-files", state: "everyone" });
  clearSwitchCache();

  const setSetting = async (name: string, value: string | null) => {
    await db.delete(s.chapterSettings).where(eq(s.chapterSettings.name, name));
    if (value !== null)
      await db.insert(s.chapterSettings).values({ name, value });
  };
  const setting = async (name: string) =>
    (
      (await db
        .select()
        .from(s.chapterSettings)
        .where(eq(s.chapterSettings.name, name))) as { value: string }[]
    )[0]?.value ?? null;
  /** Puts a working files account in the server's settings. */
  const connect = async (email = filesEmail) => {
    for (const [name, value] of Object.entries(accountSetting("files", email)))
      vi.stubEnv(name, value);
    await setAccess(db, "files", {}, process.env);
  };
  const folder = await drive.folder();
  vi.stubEnv("GOOGLE_FILES_ACCOUNT", "");
  if (setUp) {
    await connect();
    await setSetting("sharedFileUploadFolderId", folder);
  }

  const actions = await load("@root/server/actions/shared-files.ts");
  /** Calls an action as someone (null: nobody signed in). */
  const as =
    (who: { id: string } | null) => async (action: string, input: object) => {
      if (typeof actions[action] !== "function")
        throw new Error(`server/actions/shared-files.ts has no ${action}.`);
      return actions[action](db, who && { memberId: who.id }, input);
    };
  const call = as(officer);
  const start = (over: Record<string, unknown> = {}) =>
    call("startSharedFileUpload", {
      name: `Spring formal flyer ${mark}.pdf`,
      size: 1000,
      contentType: PDF,
      ...over,
    });
  /** Starts an upload and sends all of it. */
  const uploaded = async (content = bytes(1000), over = {}) => {
    const started = await start({ size: content.length, ...over });
    expect(started, JSON.stringify(started)).toMatchObject({
      ok: true,
      data: { status: "ready" },
    });
    const sessionUrl = started.data.sessionUrl as string;
    const sent = await sendTo(sessionUrl, content);
    expect(sent.status).toBe(200);
    return { sessionUrl, driveFileId: sent.file!.id };
  };
  /** Uploads a file and adds it to the list. */
  const added = async (name = "Spring formal flyer") => {
    const { sessionUrl, driveFileId } = await uploaded();
    const r = await call("finishSharedFileUpload", { driveFileId, name });
    expect(r, JSON.stringify(r)).toMatchObject({
      ok: true,
      data: { status: "added" },
    });
    return { id: r.data.id as string, driveFileId, sessionUrl };
  };
  type Row = {
    id: string;
    key: string;
    name: string;
    kind: string;
    url: string;
    site: string;
    slug: string;
    driveFileId: string | null;
    resourceKey: string | null;
    fileCreatedAt: Date | null;
    fileModifiedAt: Date | null;
    addedByMemberId: string;
    folderId: string | null;
    uploaded: boolean;
  };
  return {
    db,
    s,
    eq,
    mark,
    filesEmail,
    folder,
    officer,
    plain,
    other,
    insert,
    member,
    connect,
    setSetting,
    setting,
    tokens,
    as,
    call,
    start,
    uploaded,
    added,
    clearSwitchCache,
    files: async () => (await db.select().from(s.sharedFiles)) as Row[],
    notices: async () =>
      (await db.select().from(s.notifications)) as {
        memberId: string;
        kind: string;
      }[],
    audits: async () =>
      (await db.select().from(s.auditLog)) as {
        recordType: string;
        recordId: string;
      }[],
    sessions: () => drive.uploads(mark),
  };
}

/** Runs the queued work half an hour from now, when the wait after adding a file is over. */
async function deliverLater(db: unknown) {
  const clock = await load("@root/server/clock.ts");
  const { handlers } = await load("@root/server/jobs/handlers.ts");
  const { processOutbox } = await load("@root/server/jobs/outbox.ts");
  clock.pinClock(new Date(Date.now() + 30 * 60_000));
  try {
    await processOutbox(db, handlers);
  } finally {
    clock.unpinClock();
  }
}

describe("Who may upload a shared file", () => {
  /** Every upload action with input that would work for an officer. */
  const calls = (fileId = NOBODY): [string, object][] => [
    ["startSharedFileUpload", { name: "a.pdf", size: 10, contentType: PDF }],
    ["finishSharedFileUpload", { driveFileId: "1".repeat(33), name: "A" }],
    [
      "cancelSharedFileUpload",
      {
        sessionUrl: `${google.url}/upload/drive/v3/files?uploadType=resumable&upload_id=x`,
      },
    ],
    [
      "newSharedFileVersion",
      { fileId, name: "a.pdf", size: 10, contentType: PDF },
    ],
    ["finishSharedFileVersion", { fileId }],
  ];

  it("Confirm only 'manage shared files' may start, finish or cancel an upload or upload a new version, and nobody signed in may", async () => {
    const w = await world();
    for (const [action, input] of calls()) {
      expect(await w.as(w.plain)(action, input), action).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect((await w.as(null)(action, input)).error, action).toBe(
        "not-signed-in",
      );
    }
  });

  it("Confirm every upload action answers not found while the shared files switch is off, even for an admin", async () => {
    const w = await world();
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(w.eq(w.s.featureSwitches.name, "shared-files"));
    w.clearSwitchCache();
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });
    for (const [action, input] of calls())
      expect((await w.as(admin)(action, input)).error, action).toBe(
        "not-found",
      );
  });

  it("Confirm an officer who holds no position account can upload", async () => {
    const w = await world();
    expect(await w.start()).toMatchObject({
      ok: true,
      data: { status: "ready" },
    });
  });
});

describe("Starting an upload", () => {
  it("Confirm HQ starts a session as its files account, in the upload folder, for HQ's own address, and hands over Google's address for it", async () => {
    const w = await world();
    const r = await w.start({ size: 2_400_000 });
    expect(r, JSON.stringify(r)).toMatchObject({
      ok: true,
      data: { status: "ready" },
    });
    const address = new URL(r.data.sessionUrl);
    expect(address.origin).toBe(google.url);
    expect(address.pathname).toBe("/upload/drive/v3/files");
    const [session, ...rest] = await w.sessions();
    expect(rest).toEqual([]);
    expect(session).toMatchObject({
      startedBy: w.filesEmail,
      parents: [w.folder],
      origin: HQ,
      state: "open",
    });
    expect(session!.name).toContain(`Spring formal flyer ${w.mark}`);
    // Nothing is in the list yet, and nobody has heard.
    expect(await w.files()).toEqual([]);
    expect(await w.notices()).toEqual([]);
  });

  const KINDS: [string, string][] = [
    ["flyer.pdf", PDF],
    ["photo.png", "image/png"],
    ["photo.jpg", "image/jpeg"],
    ["photo.webp", "image/webp"],
    ["letter.doc", "application/msword"],
    [
      "letter.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
    ["budget.xls", "application/vnd.ms-excel"],
    [
      "budget.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ],
    ["slides.ppt", "application/vnd.ms-powerpoint"],
    [
      "slides.pptx",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ],
  ];

  it("Confirm PDFs, images, and Word, Excel and PowerPoint files of up to 50 MB are taken", async () => {
    const w = await world();
    for (const [name, contentType] of KINDS)
      expect(await w.start({ name, contentType }), name).toMatchObject({
        ok: true,
        data: { status: "ready" },
      });
    expect(await w.start({ size: 50 * MB })).toMatchObject({
      ok: true,
      data: { status: "ready" },
    });
  });

  it("Confirm a file over 50 MB or of another kind is refused before Google hears of it", async () => {
    const w = await world();
    const big = await w.start({ size: 50 * MB + 1 });
    expect(big.error).toBe("invalid-input");
    expect(big.fieldErrors.size?.length).toBeGreaterThan(0);
    for (const [name, contentType] of [
      [`${w.mark}.mp4`, "video/mp4"],
      [`${w.mark}.zip`, "application/zip"],
      [`${w.mark}.html`, "text/html"],
      [`${w.mark}.exe`, "application/x-msdownload"],
    ]) {
      const r = await w.start({ name, contentType });
      expect(r.error, name).toBe("invalid-input");
      expect(r.fieldErrors.contentType?.length, name).toBeGreaterThan(0);
    }
    expect(await w.sessions()).toEqual([]);
  });

  it("Confirm a browser that sends more than the size it gave can't get a file over 50 MB into the list", async () => {
    const w = await world();
    const started = await w.start({ size: 1000 });
    const sent = await sendTo(started.data.sessionUrl, bytes(50 * MB + 1));
    if (sent.file) {
      const r = await w.call("finishSharedFileUpload", {
        driveFileId: sent.file.id,
        name: "Too big",
      });
      expect(r.ok && r.data.status === "added").toBe(false);
    }
    expect(await w.files()).toEqual([]);
  });

  const notReady: [
    string,
    (w: Awaited<ReturnType<typeof world>>) => unknown,
    "not-set-up" | "reconnect",
  ][] = [
    [
      "no upload folder is chosen",
      (w) => w.setSetting("sharedFileUploadFolderId", null),
      "not-set-up",
    ],
    [
      "the files account isn't set up",
      () => vi.stubEnv("GOOGLE_FILES_ACCOUNT", ""),
      "not-set-up",
    ],
    [
      "Google ended its access earlier",
      (w) => setAccess(w.db, "files", { brokenAt: new Date() }, process.env),
      "reconnect",
    ],
  ];
  // "Not set up" is only for what was never done: an account that is set up
  // and can't be used now needs the account put right, not a folder chosen.
  for (const [what, change, status] of notReady)
    it(`Confirm uploads answer ${status} when ${what}, and nothing is started`, async () => {
      const w = await world();
      await change(w);
      expect(await w.start()).toEqual({
        ok: true,
        data: { status },
      });
      expect(await w.sessions()).toEqual([]);
    });

  it("Confirm when Google turns out to have ended the files account's access, the upload says the account needs reconnecting and the account is marked disconnected", async () => {
    const w = await world();
    // The fake only revokes a token it has seen used.
    await w.start();
    const revoked = await fetch(`${google.url}/revoke`, {
      method: "POST",
      body: new URLSearchParams({ token: `refresh-${w.filesEmail}` }),
    });
    expect(revoked.ok).toBe(true);
    expect(await w.start()).toEqual({
      ok: true,
      data: { status: "reconnect" },
    });
    expect((await w.tokens.getGoogleConnection(w.db, "files")).status).toBe(
      "broken",
    );
  });

  it("Confirm when Google doesn't answer, HQ says so and adds nothing, and the same upload works once Google is back", async () => {
    const w = await world();
    await drive.mode(w.mark, "unavailable");
    expect(await w.start()).toEqual({
      ok: true,
      data: { status: "google-unavailable" },
    });
    await drive.mode(w.mark, "ok");
    const { driveFileId } = await w.uploaded();
    await drive.mode(driveFileId, "unavailable");
    const finish = () =>
      w.call("finishSharedFileUpload", { driveFileId, name: "Flyer" });
    expect(await finish()).toEqual({
      ok: true,
      data: { status: "google-unavailable" },
    });
    expect(await w.files()).toEqual([]);
    expect(await w.notices()).toEqual([]);
    await drive.mode(driveFileId, "ok");
    expect(await finish()).toMatchObject({ data: { status: "added" } });
  });
});

describe("Finishing an upload", () => {
  it("Confirm finishing an upload again adds nothing, and with another name says the first try was kept", async () => {
    const w = await world();
    const { driveFileId } = await w.uploaded();
    const audits = (await w.audits()).length;
    const finish = (name: string) =>
      w.call("finishSharedFileUpload", { driveFileId, name });
    expect(await finish("Flyer")).toMatchObject({ data: { status: "added" } });

    const same = await finish("Flyer");
    expect(same).toMatchObject({ ok: true });
    expect(same).not.toHaveProperty("keptFirst");
    expect(await finish("Spring flyer")).toMatchObject({
      ok: true,
      data: { name: "Flyer" },
      keptFirst: true,
    });
    expect((await w.files()).map((f: { name: string }) => f.name)).toEqual([
      "Flyer",
    ]);
    expect((await w.audits()).length).toBe(audits + 1);
  });

  it("Confirm adding an uploaded file lets anyone with the link view it, saves its id, resource key, name and dates, and notifies every member once, a few minutes later", async () => {
    const w = await world();
    const { driveFileId } = await w.uploaded();
    expect((await drive.file(driveFileId))!.anyone).toBe(false);
    const audits = (await w.audits()).length;

    const finish = () =>
      w.call("finishSharedFileUpload", {
        driveFileId,
        name: "  Spring formal flyer  ",
      });
    const r = await finish();
    expect(r, JSON.stringify(r)).toMatchObject({
      ok: true,
      data: { status: "added", name: "Spring formal flyer" },
    });
    const inDrive = (await drive.file(driveFileId))!;
    expect(inDrive.anyone).toBe(true);
    const [row, ...rest] = await w.files();
    expect(rest).toEqual([]);
    expect(row).toMatchObject({
      id: r.data.id,
      name: "Spring formal flyer",
      kind: "pdf",
      site: "drive.google.com",
      driveFileId,
      resourceKey: inDrive.resourceKey,
      fileCreatedAt: new Date(inDrive.createdTime),
      fileModifiedAt: new Date(inDrive.modifiedTime),
      addedByMemberId: w.officer.id,
      folderId: null,
      uploaded: true,
    });
    expect(row!.slug).toBeTruthy();
    expect(new URL(row!.url).hostname).toBe("drive.google.com");
    expect(row!.url).toContain(driveFileId);
    const everyone = [w.officer.id, w.plain.id, w.other.id].sort();
    // Nobody is told at once; the waiting job tells them.
    expect(await w.notices()).toEqual([]);
    await deliverLater(w.db);
    const notices = await w.notices();
    expect(notices.map((n) => n.memberId).sort()).toEqual(everyone);
    expect(new Set(notices.map((n) => n.kind))).toEqual(
      new Set(["file-added"]),
    );
    const entries = (await w.audits()).slice(audits);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.recordId).toBe(row!.id);

    // A double press adds it once and tells nobody again.
    await finish();
    await deliverLater(w.db);
    expect(await w.files()).toHaveLength(1);
    expect(await w.notices()).toHaveLength(everyone.length);

    // It's the same file as a link to it.
    const pasted = await w.call("checkSharedLink", { url: row!.url });
    expect(pasted.data.status).toBe("already-added");
  });

  it("Confirm an upload made inside a folder lands in that folder, and one into a folder that's gone adds nothing", async () => {
    const w = await world();
    const rush = await w.insert(w.s.sharedFileFolders, {
      name: "Rush week",
      slug: "rush-week",
      createdByMemberId: w.officer.id,
    });
    const { driveFileId } = await w.uploaded();
    const gone = await w.call("finishSharedFileUpload", {
      driveFileId,
      name: "Flyer",
      folderId: NOBODY,
    });
    expect(gone.error).toBe("not-found");
    expect(await w.files()).toEqual([]);
    const r = await w.call("finishSharedFileUpload", {
      driveFileId,
      name: "Flyer",
      folderId: rush.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.files())[0]!.folderId).toBe(rush.id);
    // HQ's folders are HQ's own: in Drive it stays in the upload folder.
    expect((await drive.file(driveFileId))!.parents).toEqual([w.folder]);
  });

  it("Confirm an uploaded file needs a name", async () => {
    const w = await world();
    const { driveFileId } = await w.uploaded();
    const r = await w.call("finishSharedFileUpload", {
      driveFileId,
      name: "  ",
    });
    expect(r.error).toBe("invalid-input");
    expect(r.fieldErrors.name).toContain("Give the file a name.");
    expect(await w.files()).toEqual([]);
  });

  it("Confirm HQ refuses, and never shares, a Drive file its files account didn't put in the upload folder", async () => {
    const w = await world();
    const elsewhere = await drive.folder({ name: "Private" });
    const driveId = (await drive.file(w.folder))!.driveId;
    const cases: [string, string][] = [
      [
        "a file in another folder",
        await drive.put({
          name: "Minutes",
          anyone: false,
          driveId,
          parents: [elsewhere],
        }),
      ],
      [
        "a file in someone's own Drive",
        await drive.put({ name: "Diary", anyone: false }),
      ],
      [
        "a file someone else put in the upload folder",
        await drive.put({
          name: "Planted",
          anyone: false,
          driveId,
          parents: [w.folder],
          hiddenFromHq: true,
        }),
      ],
      [
        "an upload that was given up",
        await drive.put({
          name: "Trashed",
          anyone: false,
          driveId,
          parents: [w.folder],
          trashed: true,
        }),
      ],
      ["the upload folder itself", w.folder],
    ];
    for (const [what, driveFileId] of cases) {
      const r = await w.call("finishSharedFileUpload", {
        driveFileId,
        name: "Sneaky",
      });
      expect(r, what).toEqual({ ok: false, error: "not-found" });
      expect((await drive.file(driveFileId))!.anyone, what).toBe(false);
    }
    const missing = await w.call("finishSharedFileUpload", {
      driveFileId: `1${randomUUID().replace(/-/g, "")}`,
      name: "Sneaky",
    });
    expect(missing).toEqual({ ok: false, error: "not-found" });
    expect(await w.files()).toEqual([]);
    expect(await w.notices()).toEqual([]);
  });

  it("Confirm a file Google won't let anyone open isn't added and nobody is notified, and one it won't share just yet is added once when finished again", async () => {
    const w = await world();
    const driveId = (await drive.file(w.folder))!.driveId;
    const driveFileId = await drive.put({
      name: "Locked",
      anyone: false,
      shareable: false,
      driveId,
      parents: [w.folder],
    });
    const r = await w.call("finishSharedFileUpload", {
      driveFileId,
      name: "Locked",
    });
    expect(r, JSON.stringify(r)).toMatchObject({
      ok: true,
      data: { status: "cant-share" },
    });
    expect(await w.files()).toEqual([]);
    expect(await w.notices()).toEqual([]);

    // Google refuses to share another one because too many were shared just now.
    const later = await w.uploaded();
    const finish = () =>
      w.call("finishSharedFileUpload", {
        driveFileId: later.driveFileId,
        name: "Flyer",
      });
    await drive.mode(later.driveFileId, "sharing-too-fast");
    expect(await finish()).toMatchObject({
      ok: true,
      data: { status: "too-fast" },
    });
    expect(await w.files()).toEqual([]);
    expect(await w.notices()).toEqual([]);

    await drive.mode(later.driveFileId, "ok");
    expect(await finish()).toMatchObject({
      ok: true,
      data: { status: "added" },
    });
    expect((await w.files()).map((f) => f.driveFileId)).toEqual([
      later.driveFileId,
    ]);
    await deliverLater(w.db);
    const told = (await w.notices()).map((n) => n.memberId);
    expect(told.length).toBeGreaterThan(0);
    expect(new Set(told).size).toBe(told.length);
  });
});

describe("Cancelling an upload", () => {
  it("Confirm cancelling a running upload ends its session, and cancelling a finished one moves its file to Drive's trash, with nothing added and nobody told", async () => {
    const w = await world();
    const running = await w.start();
    const { sessionUrl } = running.data;
    const r = await w.call("cancelSharedFileUpload", { sessionUrl });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.sessions())[0]!.state).toBe("cancelled");
    expect((await sendTo(sessionUrl, bytes(1000))).status).toBe(404);

    const finished = await w.uploaded();
    expect((await drive.file(finished.driveFileId))!.trashed).toBe(false);
    const second = await w.call("cancelSharedFileUpload", finished);
    expect(second.ok, JSON.stringify(second)).toBe(true);
    expect((await drive.file(finished.driveFileId))!.trashed).toBe(true);
    expect(await w.files()).toEqual([]);
    expect(await w.notices()).toEqual([]);
  });

  it("Confirm HQ sends nothing to a session address that isn't Google's upload address", async () => {
    const w = await world();
    const { driveFileId, sessionUrl } = await w.uploaded();
    const asked: string[] = [];
    const elsewhere = createServer((req, res) => {
      asked.push(`${req.method} ${req.url}`);
      res.end("{}");
    });
    await new Promise<void>((ok) => elsewhere.listen(0, "127.0.0.1", ok));
    const { port } = elsewhere.address() as AddressInfo;
    const query = new URL(sessionUrl).search;
    const host = new URL(google.url).host;
    try {
      for (const address of [
        `http://127.0.0.1:${port}/upload/drive/v3/files${query}`,
        `http://${host}@127.0.0.1:${port}/upload/drive/v3/files${query}`,
        `${google.url}/drive/v3/files/${w.folder}${query}`,
        `${google.url}/upload/drive/v3/files/../../../../drive/v3/files/${w.folder}${query}`,
        "file:///etc/hosts",
        "not an address",
      ]) {
        const r = await w.call("cancelSharedFileUpload", {
          sessionUrl: address,
          driveFileId,
        });
        expect(r.error, address).toBe("invalid-input");
      }
      expect(asked).toEqual([]);
      expect((await drive.file(driveFileId))!.trashed).toBe(false);
      expect((await drive.file(w.folder))!.trashed).toBe(false);
    } finally {
      elsewhere.close();
    }
  });

  it("Confirm cancelling never deletes a file that's in the list, one that was removed from it, one outside the upload folder or the folder itself", async () => {
    const w = await world();
    const listed = await w.added();
    const removed = await w.added("Old flyer");
    expect((await w.call("removeSharedFile", { fileId: removed.id })).ok).toBe(
      true,
    );
    const outside = await drive.put({ name: "Minutes", anyone: false });
    const cases: [string, string, string?][] = [
      ["in the list", listed.driveFileId, listed.sessionUrl],
      ["removed from the list", removed.driveFileId],
      ["outside the upload folder", outside],
      ["the upload folder", w.folder],
    ];
    for (const [what, driveFileId, own] of cases) {
      // Someone else's file, named along with an upload of the officer's own.
      const sessionUrl = own ?? (await w.start()).data.sessionUrl;
      await w.call("cancelSharedFileUpload", { sessionUrl, driveFileId });
      expect((await drive.file(driveFileId))!.trashed, what).toBe(false);
    }
    expect((await w.files()).map((f) => f.id)).toEqual([listed.id]);
  });

  it("Confirm cancelling the upload that added a file leaves the file in Drive after it was removed from the list", async () => {
    const w = await world();
    const file = await w.added();
    expect((await w.call("removeSharedFile", { fileId: file.id })).ok).toBe(
      true,
    );
    const r = await w.call("cancelSharedFileUpload", {
      sessionUrl: file.sessionUrl,
      driveFileId: file.driveFileId,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await drive.file(file.driveFileId)).toMatchObject({
      trashed: false,
      anyone: true,
      parents: [w.folder],
    });
  });

  it("Confirm cancelling an upload whose file Google wouldn't share moves the file to Drive's trash", async () => {
    const w = await world();
    const upload = await w.uploaded();
    await drive.put({
      ...(await drive.file(upload.driveFileId))!,
      shareable: false,
    });
    const r = await w.call("finishSharedFileUpload", {
      driveFileId: upload.driveFileId,
      name: "Locked",
    });
    expect(r.ok && r.data.status === "added", JSON.stringify(r)).toBe(false);
    await w.call("cancelSharedFileUpload", upload);
    expect(await w.files()).toEqual([]);
    expect((await drive.file(upload.driveFileId))!.trashed).toBe(true);
  });
});

describe("A new version of an uploaded file", () => {
  it("Confirm a new version replaces the content of the same Drive file, moves its last-updated date, keeps its link, name and place, and notifies nobody", async () => {
    const w = await world();
    const file = await w.added();
    const [before] = await w.files();
    const notices = (await w.notices()).length;
    const audits = (await w.audits()).length;

    const next = bytes(300_000, 9);
    const started = await w.call("newSharedFileVersion", {
      fileId: file.id,
      name: "flyer v2.pdf",
      size: next.length,
      contentType: PDF,
    });
    expect(started, JSON.stringify(started)).toMatchObject({
      ok: true,
      data: { status: "ready" },
    });
    const [session] = (await drive.uploads(file.driveFileId)).filter(
      (u) => u.version,
    );
    expect(session).toMatchObject({
      fileId: file.driveFileId,
      startedBy: w.filesEmail,
      origin: HQ,
    });
    expect((await sendTo(started.data.sessionUrl, next)).status).toBe(200);
    const r = await w.call("finishSharedFileVersion", { fileId: file.id });
    expect(r, JSON.stringify(r)).toMatchObject({
      ok: true,
      data: { status: "updated", id: file.id },
    });

    const inDrive = (await drive.file(file.driveFileId))!;
    expect(inDrive.sha256).toBe(sha256(next));
    expect(inDrive.anyone).toBe(true);
    const [after, ...rest] = await w.files();
    expect(rest).toEqual([]);
    expect(after!.fileModifiedAt).toEqual(new Date(inDrive.modifiedTime));
    expect(after!.fileModifiedAt!.getTime()).toBeGreaterThan(
      before!.fileModifiedAt!.getTime(),
    );
    for (const same of [
      "id",
      "url",
      "slug",
      "name",
      "driveFileId",
      "folderId",
      "addedByMemberId",
    ] as const)
      expect(after![same], same).toEqual(before![same]);
    expect((await w.notices()).length, "nobody is told again").toBe(notices);
    const entries = (await w.audits()).slice(audits);
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) expect(entry.recordId).toBe(file.id);
  });

  it("Confirm a new version follows the same kinds and size, and is only for files uploaded from HQ", async () => {
    const w = await world();
    const file = await w.added();
    const ask = (over: object) =>
      w.call("newSharedFileVersion", {
        fileId: file.id,
        name: "v2.pdf",
        size: 1000,
        contentType: PDF,
        ...over,
      });
    expect((await ask({ size: 50 * MB + 1 })).fieldErrors.size).toBeDefined();
    expect(
      (await ask({ name: "v2.mp4", contentType: "video/mp4" })).fieldErrors
        .contentType,
    ).toBeDefined();
    expect((await ask({ fileId: NOBODY })).error).toBe("not-found");

    const driveId = await drive.put({ name: "Handbook" });
    const linked = await w.insert(w.s.sharedFiles, {
      key: `drive:${driveId}`,
      url: `https://drive.google.com/file/d/${driveId}/view`,
      name: "Handbook",
      title: "Handbook",
      kind: "pdf",
      site: "drive.google.com",
      driveFileId: driveId,
      addedByMemberId: w.officer.id,
      slug: "handbook",
    });
    const r = await ask({ fileId: linked.id });
    expect(r.ok, "a linked file").toBe(false);
    expect(
      (await drive.uploads(driveId)).filter((u) => u.version),
      "Google isn't asked to change a linked file",
    ).toEqual([]);
    expect(
      (await drive.uploads(file.driveFileId)).filter((u) => u.version),
    ).toEqual([]);
  });

  it("Confirm giving up a new version partway leaves the file as it was, in Drive and in the list", async () => {
    const w = await world();
    const file = await w.added();
    const was = (await drive.file(file.driveFileId))!;
    const started = await w.call("newSharedFileVersion", {
      fileId: file.id,
      name: "v2.pdf",
      size: 1000,
      contentType: PDF,
    });
    const r = await w.call("cancelSharedFileUpload", {
      sessionUrl: started.data.sessionUrl,
      driveFileId: file.driveFileId,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await sendTo(started.data.sessionUrl, bytes(1000))).status).toBe(
      404,
    );
    expect(await drive.file(file.driveFileId)).toEqual(was);
    expect(await w.files()).toHaveLength(1);
  });

  const versionOf = (
    w: Awaited<ReturnType<typeof world>>,
    fileId: string,
    size = 1000,
  ) =>
    w.call("newSharedFileVersion", {
      fileId,
      name: "v2.pdf",
      size,
      contentType: PDF,
    });

  it("Confirm a new version finishes for a file uploaded before another upload folder was chosen, and for one moved to another folder in Drive", async () => {
    const w = await world();
    const earlier = await w.added("Uploaded earlier");
    const moved = await w.added("Moved in Drive");
    await w.setSetting("sharedFileUploadFolderId", await drive.folder());
    const { driveId } = (await drive.file(w.folder))!;
    const elsewhere = await drive.folder({ driveId, name: "Archive" });
    await drive.put({
      ...(await drive.file(moved.driveFileId))!,
      parents: [elsewhere],
    });
    for (const [what, file, folder] of [
      ["uploaded to the folder before", earlier, w.folder],
      ["moved", moved, elsewhere],
    ] as const) {
      const next = bytes(2000, 9);
      const started = await versionOf(w, file.id, next.length);
      expect(started, `${what}: ${JSON.stringify(started)}`).toMatchObject({
        ok: true,
        data: { status: "ready" },
      });
      expect((await sendTo(started.data.sessionUrl, next)).status).toBe(200);
      const r = await w.call("finishSharedFileVersion", { fileId: file.id });
      expect(r, `${what}: ${JSON.stringify(r)}`).toMatchObject({
        ok: true,
        data: { status: "updated", id: file.id },
      });
      const inDrive = (await drive.file(file.driveFileId))!;
      expect(inDrive.sha256, what).toBe(sha256(next));
      expect(inDrive.parents, "it stays where it is").toEqual([folder]);
      const row = (await w.files()).find((f) => f.id === file.id)!;
      expect(row.fileModifiedAt, what).toEqual(new Date(inDrive.modifiedTime));
    }
  });

  it("Confirm a new version of a file that's in Drive's trash, or that HQ can't see there anymore, is refused before any upload starts", async () => {
    const w = await world();
    for (const [what, change] of [
      ["in the trash", { trashed: true }],
      ["gone", { hiddenFromHq: true }],
    ] as const) {
      const file = await w.added(`Flyer ${what}`);
      await drive.put({ ...(await drive.file(file.driveFileId))!, ...change });
      expect((await versionOf(w, file.id)).error, what).toBe("not-found");
      expect(
        (await drive.uploads(file.driveFileId)).filter((u) => u.version),
        what,
      ).toEqual([]);
    }
  });

  it("Confirm giving up a new version that had already reached Drive records it as Update file does: the new date and one entry in the audit log, however often it's given up", async () => {
    const w = await world();
    const file = await w.added();
    const { sessionUrl } = (await versionOf(w, file.id)).data;
    const next = bytes(1000, 9);
    expect((await sendTo(sessionUrl, next)).status).toBe(200);
    const audits = (await w.audits()).length;

    for (let i = 0; i < 2; i++)
      expect(
        await w.call("cancelSharedFileUpload", { sessionUrl }),
      ).toMatchObject({ ok: true, data: { status: "updated" } });
    const inDrive = (await drive.file(file.driveFileId))!;
    expect(inDrive).toMatchObject({ trashed: false, sha256: sha256(next) });
    const [listed] = await w.files();
    expect(listed!.fileModifiedAt).toEqual(new Date(inDrive.modifiedTime));
    const entries = (await w.audits()).slice(audits);
    expect(entries.map((e) => e.recordId)).toEqual([file.id]);
  });

  it("Confirm giving up a new version leaves the file in Drive when it was removed from the list in the meantime, whether or not the version had finished uploading", async () => {
    const w = await world();
    for (const finished of [true, false]) {
      const what = finished ? "finished" : "running";
      const file = await w.added(`Flyer ${what}`);
      const { sessionUrl } = (await versionOf(w, file.id)).data;
      if (finished)
        expect((await sendTo(sessionUrl, bytes(1000, 9))).status).toBe(200);
      expect((await w.call("removeSharedFile", { fileId: file.id })).ok).toBe(
        true,
      );
      const r = await w.call("cancelSharedFileUpload", {
        sessionUrl,
        driveFileId: file.driveFileId,
      });
      expect(r.ok, `${what}: ${JSON.stringify(r)}`).toBe(true);
      expect(await drive.file(file.driveFileId), what).toMatchObject({
        trashed: false,
        anyone: true,
        parents: [w.folder],
      });
    }
  });
});

describe("Removing an uploaded file", () => {
  it("Confirm an uploaded file removed from the list stays in the upload folder, still open to anyone with its link", async () => {
    const w = await world();
    const file = await w.added();
    const was = await drive.file(file.driveFileId);
    expect((await w.call("removeSharedFile", { fileId: file.id })).ok).toBe(
      true,
    );
    expect(await w.files()).toEqual([]);
    expect(await drive.file(file.driveFileId)).toEqual(was);
    expect(was).toMatchObject({ parents: [w.folder], trashed: false });
  });
});

describe("The upload folder", () => {
  const choose = async (w: Awaited<ReturnType<typeof world>>, id: string) => {
    const { chooseSharedFileUploadFolder } = await load(
      "@root/server/actions/upload-settings.ts",
    );
    return chooseSharedFileUploadFolder(w.db, { folderId: id });
  };

  it("Confirm uploads work once the system admin has chosen a folder, and the choice is in the audit log", async () => {
    const w = await world({ setUp: false });
    await w.connect();
    expect((await w.start()).data.status).toBe("not-set-up");
    const audits = (await w.audits()).length;
    const r = await choose(w, w.folder);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await w.setting("sharedFileUploadFolderId")).toBe(w.folder);
    expect((await w.audits()).length).toBe(audits + 1);
    expect((await w.start()).data.status).toBe("ready");
  });

  it("Confirm the chosen folder's Drive name is kept for the Uploads row, and no name is kept before one is chosen", async () => {
    const w = await world({ setUp: false });
    await w.connect();
    const { uploadSetup } = await load("@root/server/shared-files/uploads.ts");
    expect(await uploadSetup(w.db)).toMatchObject({ state: "no-folder" });
    const id = await drive.folder({ name: "Chapter uploads" });
    expect((await choose(w, id)).ok).toBe(true);
    expect(await uploadSetup(w.db)).toMatchObject({
      state: "ready",
      folderId: id,
      folderName: "Chapter uploads",
    });
  });

  it("Confirm something that isn't a folder HQ's files account can use is refused, saying The app can't add files to it, and the folder chosen before stays", async () => {
    const w = await world();
    for (const [what, id] of [
      ["a file", await drive.put({ name: "Not a folder" })],
      [
        "a folder picked as another account",
        await drive.folder({ hiddenFromHq: true }),
      ],
      ["a folder in the trash", await drive.folder({ trashed: true })],
      ["nothing", `1${randomUUID().replace(/-/g, "")}`],
    ] as const)
      expect(await choose(w, id), what).toMatchObject({
        ok: false,
        fieldErrors: {
          folderId: [
            "The app can't add files to that folder. Choose another one.",
          ],
        },
      });
    expect(await w.setting("sharedFileUploadFolderId")).toBe(w.folder);
  });
});

describe("HQ's files account", () => {
  it("Confirm the files account asks for the drive.file permission and nothing else, and no other HQ account has Drive access", async () => {
    const { GOOGLE_ACCOUNTS } = await load("@root/server/google/accounts.ts");
    const { approvalUrl, RETURN_ADDRESS } = await load(
      "@root/server/google/approval.ts",
    );
    expect(GOOGLE_ACCOUNTS.files).toEqual({
      label: "Files account",
      scopes: [DRIVE_FILE_SCOPE],
      setting: "GOOGLE_FILES_ACCOUNT",
    });
    for (const [account, { scopes }] of Object.entries(GOOGLE_ACCOUNTS) as [
      string,
      { scopes: string[] },
    ][])
      if (account !== "files")
        expect(scopes.join(" "), account).not.toContain("auth/drive");
    const asked = new URL(
      approvalUrl({
        account: "files",
        address: "files@example.test",
        clientId: "e2e-internal-client",
        state: "s",
      }),
    ).searchParams;
    expect(asked.get("client_id")).toBe("e2e-internal-client");
    expect(asked.get("redirect_uri")).toBe(RETURN_ADDRESS);
    expect(asked.get("scope")!.split(" ").sort()).toEqual(
      ["openid", "email", DRIVE_FILE_SCOPE].sort(),
    );
  });

  it("Confirm the files account's address is the one in its setting", async () => {
    const w = await world();
    const { googleAddress } = await load("@root/server/google/accounts.ts");
    expect(googleAddress("files")).toBe(w.filesEmail);
    expect((await w.tokens.getGoogleConnection(w.db, "files")).email).toBe(
      w.filesEmail,
    );
  });

  it("Confirm the admins' warning says uploads are off when the files account lost access, and counts the accounts when others can't be used too", async () => {
    const w = await world();
    const { loadGoogleStatus } = await load("@root/server/google/status.ts");
    const { googleWarning } = await load("@root/server/google/warning.ts");
    const words = async () => {
      const warning = googleWarning(await loadGoogleStatus(w.db));
      return warning && `${warning.lead} ${warning.text}`;
    };
    const ask =
      "Ask the system admin to fix it. The System page tells them how.";
    const note = (
      account: "sending" | "calendar" | "files",
      noted: { brokenAt?: Date; refusedAt?: Date } = { brokenAt: new Date() },
    ) => setAccess(w.db, account, noted, process.env);
    for (const account of ["sending", "calendar"] as const) {
      for (const [name, value] of Object.entries(
        accountSetting(account, `${account}-${w.mark}@example.test`),
      ))
        vi.stubEnv(name, value);
      await note(account, {});
    }
    expect(await words()).toBeNull();

    await note("files");
    expect(await words()).toBe(
      `The app can't upload files. Google ended its access to the files account. Uploads to shared files are off. ${ask}`,
    );
    await note("sending");
    expect(await words()).toBe(
      `The app lost its Google connection. Google ended its access to 2 of its Google accounts. ${ask}`,
    );
    await note("calendar");
    expect(await words()).toBe(
      `The app lost its Google connection. Google ended its access to all 3 of its Google accounts. ${ask}`,
    );

    // One that only lacks a permission still does its other work, so it
    // doesn't count.
    await note("calendar", { refusedAt: new Date() });
    expect(await words()).toBe(
      `The app lost its Google connection. Google ended its access to 2 of its Google accounts. ${ask}`,
    );

    // Not all for the same reason: one isn't allowed by the Workspace.
    const { noteStopped } = await load("@root/server/stopped.ts");
    await noteStopped(w.db, "calendar", "not-allowed");
    expect(await words()).toBe(
      `The app lost its Google connection. All 3 of its Google accounts aren't working. ${ask}`,
    );
    await note("sending", {});
    expect(await words()).toBe(
      `The app lost its Google connection. 2 of its Google accounts aren't working. ${ask}`,
    );
  });
});
