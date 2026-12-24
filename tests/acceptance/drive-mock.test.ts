// Acceptance tests for the mock of Google Drive. These are Vitest integration
// tests (PGlite). HQ's own code talks to the mock the way it does on the dev
// site, the browser's part goes to the mock as HQ's own address and Google's
// picker would, and any call that gets past it fails.
import http from "node:http";
import https from "node:https";
import { afterEach, describe, expect, it, vi } from "vitest";
import inSharedDrive from "../../server/mocks/answers/drive/file-in-a-shared-drive.json";
import inSomeonesDrive from "../../server/mocks/answers/drive/file-in-someones-drive.json";
import {
  cancelSharedFileUpload,
  finishSharedFileUpload,
  startSharedFileUpload,
} from "../../server/actions/shared-files.ts";
import { pinClock, unpinClock } from "../../server/clock.ts";
import type { Database } from "../../server/db/index.ts";
import {
  admins,
  chapterSettings,
  featureSwitches,
  members,
  terms,
} from "../../server/db/schema.ts";
import { clearSwitchCache } from "../../server/features/check.ts";
import { consentUrl } from "../../server/google/connect.ts";
import { saveGoogleConnection } from "../../server/google/tokens.ts";
import { checkLinkedFile } from "../../server/links/check.ts";
import { createMocks, type Mocks } from "../../server/mocks/index.ts";
import { mockSettings } from "../../server/mocks/settings.ts";
import {
  readDriveFile,
  shareWithAnyone,
} from "../../server/shared-files/drive.ts";
import {
  isUsableFolder,
  shareUpload,
  startUpload,
} from "../../server/shared-files/uploads.ts";
import { createTestDb } from "../support/db.ts";

// This server's mocks, on the test's database in place of the app's.
const onHand = vi.hoisted(() => ({ mocks: null as unknown }));
vi.mock("../../server/mocks/here.ts", () => ({
  hqMocks: () => onHand.mocks,
}));

const HQ = "http://localhost:3000";
const RETURN = `${HQ}/api/google/callback`;
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/drive/v3/files";
const LOST = "https://connection-lost.invalid/";
const ACCOUNT = "hq-files@example.test";
const MEMBER = "riley@example.test";
const SCOPE = "https://www.googleapis.com/auth/drive.file openid email";
const PDF = "application/pdf";
/** The pieces a file is sent in are multiples of this. */
const PIECE = 256 * 1024;
const SIZE = 600 * 1024;

const open: { close: () => Promise<void> }[] = [];
const network: ReturnType<typeof vi.fn>[] = [];
afterEach(async () => {
  unpinClock();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  clearSwitchCache();
  while (open.length) await open.pop()!.close();
  // Nothing HQ or the mock did may have reached the network.
  for (const call of network.splice(0)) expect(call).not.toHaveBeenCalled();
});

/** HQ with its files account connected through the mock's consent page. */
async function world() {
  pinClock(new Date());
  const t = await createTestDb();
  open.push(t);
  const db: Database = t.db;
  vi.stubEnv("APP_STAND_IN", "1");
  vi.stubEnv("APP_MOCKS", "1");
  vi.stubEnv("BETTER_AUTH_URL", HQ);
  vi.stubEnv("BETTER_AUTH_SECRET", "made-up-better-auth-secret-for-tests");
  for (const [name, value] of Object.entries(
    mockSettings({ APP_MOCKS: "1", BETTER_AUTH_URL: HQ }),
  )) {
    vi.stubEnv(name, value);
  }
  // No job queue: nothing here needs the outbox delivered.
  vi.stubEnv("QSTASH_TOKEN", "");
  // The mock gets a database of its own: HQ calls Drive with a transaction
  // open, and a test database has one connection, so sharing it would make the
  // mock wait for the transaction that's waiting for the mock.
  const theirs = await createTestDb();
  open.push(theirs);
  const mocks: Mocks = createMocks({
    db: () => theirs.db,
    callHQ: async () => new Response(null, { status: 200 }),
    pause: async () => {},
  });
  open.push({ close: mocks.settled });
  onHand.mocks = mocks;
  const leave = () => {
    throw new Error("A call left HQ.");
  };
  const fetched = vi.fn(async (): Promise<Response> => leave());
  vi.stubGlobal("fetch", fetched);
  // Links are opened as a stranger without fetch.
  network.push(
    fetched,
    vi.spyOn(https, "request").mockImplementation(leave),
    vi.spyOn(http, "request").mockImplementation(leave),
  );

  const clientId = process.env.GOOGLE_INTERNAL_CLIENT_ID!;
  const appId = clientId.split("-")[0]!;
  const query = new URL(
    consentUrl({
      state: "made-up-state",
      redirectUri: RETURN,
      account: "files",
      address: ACCOUNT,
    }),
  ).searchParams;
  const shown = await mocks.googleSignIn.consent(query);
  if ("stopped" in shown) throw new Error(shown.stopped.why);
  const back = new URL(
    await mocks.googleSignIn.decide(query, {
      decision: "allow",
      email: ACCOUNT,
      allowed: shown.permissions.map((p) => p.scope),
    }),
  );
  const answer = await mocks.fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: back.searchParams.get("code")!,
      redirect_uri: RETURN,
      client_id: clientId,
      client_secret: process.env.GOOGLE_INTERNAL_CLIENT_SECRET!,
    }).toString(),
  });
  expect(answer.status).toBe(200);
  const tokens = (await answer.json()) as {
    refresh_token: string;
    scope: string;
  };
  await saveGoogleConnection(db, {
    account: "files",
    email: ACCOUNT,
    refreshToken: tokens.refresh_token,
    scopes: tokens.scope.split(" ").filter((s) => s.startsWith("https://")),
  });
  await db
    .insert(chapterSettings)
    .values({ name: "filesEmail", value: ACCOUNT });

  const day = (from: number) =>
    new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10);
  await db.insert(terms).values({
    name: "This term",
    startsOn: day(-30),
    endsOn: day(150),
    isCurrent: true,
  });
  await db
    .insert(featureSwitches)
    .values({ name: "shared-files", state: "everyone" })
    .onConflictDoUpdate({
      target: featureSwitches.name,
      set: { state: "everyone" },
    });
  clearSwitchCache();
  const [admin] = await db
    .insert(members)
    .values({ firstName: "Ada", lastName: "Admin", email: "ada@example.test" })
    .returning({ id: members.id });
  await db.insert(admins).values({ memberId: admin!.id });
  const actor = { memberId: admin!.id };

  /** The picker's short-lived permission for someone. */
  const signIn = async (email: string) =>
    (await mocks.drive.picker.signIn({ clientId, scope: SCOPE, email }))
      .access_token;
  const find = async (
    token: string,
    name: string,
    lists: "DOCS" | "DOCUMENTS" | "FOLDERS" = "DOCS",
  ) => {
    const found = (await mocks.drive.picker.list({ token, lists })).find(
      (f) => f.name === name,
    );
    expect(found, `${name} isn't in the picker's ${lists}`).toBeDefined();
    return found!.id;
  };
  const pick = async (
    token: string,
    name: string,
    lists: "DOCS" | "DOCUMENTS" | "FOLDERS" = "DOCS",
  ) => {
    const id = await find(token, name, lists);
    await mocks.drive.picker.pick({ token, appId, id });
    return id;
  };
  /** A request to Drive's API, with a token or the API key. */
  const get = async (
    id: string,
    { token, drives = true }: { token?: string; drives?: boolean } = {},
  ) => {
    const url = new URL(`${API}/${id}`);
    url.searchParams.set(
      "fields",
      "id,name,driveId,owners,trashed,appProperties",
    );
    if (drives) url.searchParams.set("supportsAllDrives", "true");
    if (!token) url.searchParams.set("key", process.env.GOOGLE_API_KEY!);
    const read = await mocks.fetch(url, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    return { status: read.status, json: await read.json() };
  };
  /** The upload folder, chosen as the system admin does. */
  const chooseFolder = async () => {
    const folderId = await pick(await signIn(ACCOUNT), "HQ uploads", "FOLDERS");
    await db
      .insert(chapterSettings)
      .values({ name: "sharedFileUploadFolderId", value: folderId });
    return folderId;
  };
  const start = async (folderId: string, size = SIZE) => {
    const started = await startUpload(db, {
      name: "Rules.pdf",
      size,
      contentType: PDF,
      folderId,
    });
    expect(started).toHaveProperty("sessionUrl");
    return (started as { sessionUrl: string }).sessionUrl;
  };
  /** The browser's PUT to an upload's address. */
  const put = (session: string, range: string, bytes = 0) => {
    expect(session.startsWith("/test/mocks/outside/")).toBe(true);
    return mocks.fromBrowser(
      new Request(`${HQ}${session}`, {
        method: "PUT",
        headers: { origin: HQ, "content-range": range },
        body: bytes ? new Uint8Array(bytes) : undefined,
      }),
    );
  };
  const putAll = async (session: string, size = SIZE) => {
    const sent = await put(session, `bytes 0-${size - 1}/${size}`, size);
    expect(sent.status).toBe(200);
    return ((await sent.json()) as { id: string }).id;
  };

  return {
    db,
    mocks,
    actor,
    signIn,
    find,
    pick,
    get,
    chooseFolder,
    start,
    put,
    putAll,
  };
}

const view = (id: string) => `https://drive.google.com/file/d/${id}/view`;

describe("the mock of Google Drive", () => {
  it("Confirm a file uploaded to the folder the files account picked is added, shared and opens for anyone", async () => {
    const w = await world();
    const folderId = await w.find(
      await w.signIn(ACCOUNT),
      "HQ uploads",
      "FOLDERS",
    );
    expect(await isUsableFolder(w.db, folderId)).toBe(false);
    await w.chooseFolder();
    expect(await isUsableFolder(w.db, folderId)).toBe(true);

    const started = await startSharedFileUpload(w.db, w.actor, {
      name: "Rules.pdf",
      size: SIZE,
      contentType: PDF,
    });
    expect(started).toMatchObject({ ok: true, data: { status: "ready" } });
    const { sessionUrl } = (started as { data: { sessionUrl: string } }).data;
    const id = await w.putAll(sessionUrl);
    const finished = await finishSharedFileUpload(w.db, w.actor, {
      driveFileId: id,
      name: "Chapter rules",
    });
    expect(finished).toMatchObject({ ok: true, data: { status: "added" } });

    expect(await w.mocks.drive.file(id)).toMatchObject({
      name: "Rules.pdf",
      mimeType: PDF,
      owner: ACCOUNT,
      parents: [folderId],
      trashed: false,
      anyone: true,
      size: SIZE,
      appProperties: { hqUpload: "added" },
    });
    expect((await w.mocks.drive.files()).map((f) => f.id)).toContain(id);
    expect(await checkLinkedFile(w.db, view(id))).toMatchObject({
      opens: "yes",
      file: { title: "Rules.pdf", driveFileId: id },
    });
  });

  it("Confirm a file is found only by the account that picked it with HQ's own app number, or with the API key when anyone may open it", async () => {
    const w = await world();
    const mine = await w.signIn(ACCOUNT);
    const theirs = await w.signIn(MEMBER);
    const budget = await w.find(mine, "Budget");

    expect((await w.get(budget, { token: mine })).status).toBe(404);
    await w.mocks.drive.picker.pick({
      token: mine,
      appId: "another-app",
      id: budget,
    });
    expect((await w.get(budget, { token: mine })).status).toBe(404);
    await w.pick(mine, "Budget");
    expect((await w.get(budget, { token: mine })).status).toBe(200);
    expect((await w.get(budget, { token: theirs })).status).toBe(404);
    expect((await w.get(budget)).status).toBe(404);

    const handbook = await w.find(mine, "Handbook.pdf");
    const open = await w.get(handbook);
    expect(open.status).toBe(200);
    expect(open.json).not.toHaveProperty("appProperties");

    const listed = async (lists: "DOCUMENTS" | "FOLDERS") =>
      (await w.mocks.drive.picker.list({ token: mine, lists })).map(
        (f) => f.name,
      );
    expect(await listed("DOCUMENTS")).toContain("Minutes");
    expect(await listed("DOCUMENTS")).not.toContain("Budget");
    expect((await listed("FOLDERS")).sort()).toEqual([
      "Chapter files",
      "HQ uploads",
    ]);
  });

  it("Confirm a picked file can be shared with anyone only by someone who may change it, and one in a shared drive needs all drives asked for", async () => {
    const w = await world();
    const token = await w.signIn(MEMBER);
    const minutes = await w.pick(token, "Minutes", "DOCUMENTS");
    const doc = `https://docs.google.com/document/d/${minutes}/edit`;
    expect((await checkLinkedFile(w.db, doc)).opens).toBe("no");
    expect(await shareWithAnyone(minutes, token)).toBe(true);
    expect((await checkLinkedFile(w.db, doc)).opens).toBe("yes");

    const plan = await w.pick(token, "Someone else's plan");
    expect(await shareWithAnyone(plan, token)).toBe(false);
    expect((await w.mocks.drive.file(plan))!.anyone).toBe(false);

    const folder = await w.pick(token, "Chapter files", "FOLDERS");
    expect((await w.get(folder, { token, drives: false })).status).toBe(404);
    const shared = await w.get(folder, { token });
    expect(shared.json.driveId).toEqual(expect.any(String));
    expect(shared.json).not.toHaveProperty("owners");
    expect(await readDriveFile(folder, { token })).toMatchObject({
      owner: null,
      sharedDriveId: shared.json.driveId,
    });
  });

  it("Confirm an upload in pieces says how far it got, and refuses a piece that isn't a multiple of 256 KB", async () => {
    const w = await world();
    const session = await w.start(await w.chooseFolder());
    const ask = () => w.put(session, `bytes */${SIZE}`);

    const nothing = await ask();
    expect(nothing.status).toBe(308);
    expect(nothing.headers.get("range")).toBeNull();
    const odd = await w.put(session, `bytes 0-999/${SIZE}`, 1000);
    expect(odd.status).toBe(400);
    const first = await w.put(session, `bytes 0-${PIECE - 1}/${SIZE}`, PIECE);
    expect(first.status).toBe(308);
    expect(first.headers.get("range")).toBe(`bytes=0-${PIECE - 1}`);
    expect((await ask()).headers.get("range")).toBe(`bytes=0-${PIECE - 1}`);
    const rest = await w.put(
      session,
      `bytes ${PIECE}-${SIZE - 1}/${SIZE}`,
      SIZE - PIECE,
    );
    expect(rest.status).toBe(200);
    expect(await rest.json()).toMatchObject({ id: expect.any(String) });
  });

  it("Confirm an upload can stop partway and go on, lose its last answer, or run out", async () => {
    const w = await world();
    const folderId = await w.chooseFolder();
    const all = `bytes 0-${SIZE - 1}/${SIZE}`;
    const ask = (session: string) => w.put(session, `bytes */${SIZE}`);
    const broken = (answer: Response) => {
      expect(answer.status).toBe(307);
      expect(answer.headers.get("location")).toBe(LOST);
    };

    const stopped = await w.start(folderId);
    await w.mocks.setFailure("drive", "upload-stops", { times: 1 });
    broken(await w.put(stopped, all, SIZE));
    const got = await ask(stopped);
    expect(got.status).toBe(308);
    const from = Number(/-(\d+)$/.exec(got.headers.get("range")!)![1]) + 1;
    expect(from).toBeLessThan(SIZE);
    const rest = await w.put(
      stopped,
      `bytes ${from}-${SIZE - 1}/${SIZE}`,
      SIZE - from,
    );
    expect(rest.status).toBe(200);

    const unheard = await w.start(folderId);
    await w.mocks.setFailure("drive", "upload-answer-lost", { times: 1 });
    broken(await w.put(unheard, all, SIZE));
    const done = await ask(unheard);
    expect(done.status).toBe(200);
    expect(await done.json()).toMatchObject({ id: expect.any(String) });

    const ended = await w.start(folderId);
    await w.mocks.setFailure("drive", "upload-ended", { times: 1 });
    expect((await w.put(ended, all, SIZE)).status).toBe(404);
  });

  it("Confirm giving up a finished upload that wasn't added puts the file in the trash", async () => {
    const w = await world();
    const session = await w.start(await w.chooseFolder());
    const id = await w.putAll(session);

    expect(
      await cancelSharedFileUpload(w.db, w.actor, { sessionUrl: session }),
    ).toMatchObject({ ok: true, data: { status: "cancelled" } });

    expect(await w.mocks.drive.file(id)).toMatchObject({ trashed: true });
    // Its details can still be read until it's deleted for good.
    expect(
      (await w.get(id, { token: await w.signIn(ACCOUNT) })).json,
    ).toMatchObject({ trashed: true });
  });

  it("Confirm HQ names each of Drive's refusals as it would the real one", async () => {
    const w = await world();
    const folderId = await w.chooseFolder();
    const file = { name: "Rules.pdf", size: SIZE, contentType: PDF, folderId };
    const uploaded = await w.putAll(await w.start(folderId));

    await w.mocks.setFailure("drive", "sharing-too-fast");
    expect(await shareUpload(w.db, uploaded)).toBe("too-fast");
    await w.mocks.setFailure("drive", "may-not-change");
    expect(await shareUpload(w.db, uploaded)).toBe("cant-share");
    expect(
      await startUpload(w.db, {
        fileId: uploaded,
        size: SIZE,
        contentType: PDF,
      }),
    ).toBe("cant-change");

    // Access that ended stays ended, so it comes last.
    for (const [failure, problem] of [
      ["drive-full", "drive-full"],
      ["shared-drive-full", "shared-drive-full"],
      ["apps-off", "not-allowed"],
      ["drive-off", "not-working"],
      ["too-many", "too-fast"],
      ["not-given", "folder-gone"],
      ["not-found", "folder-gone"],
      ["down", "google-unavailable"],
      ["answer-lost", "google-unavailable"],
      ["access-ended", "reconnect"],
    ] as const) {
      await w.mocks.setFailure("drive", failure);
      expect(await startUpload(w.db, file), failure).toBe(problem);
    }
  });
});

describe("the mock's answers and the examples the documentation shows", () => {
  /** The same field names, each holding the same kind of value. */
  const shapeOf = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(shapeOf)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, inner]) => [key, shapeOf(inner)]),
          )
        : typeof value;

  /** A file read with the fields the example shows. */
  const read = async (
    w: Awaited<ReturnType<typeof world>>,
    id: string,
    token: string,
    fields: string,
  ) => {
    const url = new URL(`${API}/${id}`);
    url.searchParams.set("fields", fields);
    url.searchParams.set("supportsAllDrives", "true");
    const answer = await w.mocks.fetch(url, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(answer.status).toBe(200);
    return await answer.json();
  };

  it("Confirm a file in a shared drive is answered with the fields of the example file-in-a-shared-drive.json, and no owner", async () => {
    const w = await world();
    const token = await w.signIn(MEMBER);
    const id = await w.pick(token, "Chapter files", "FOLDERS");
    const answer = await read(
      w,
      id,
      token,
      "name,mimeType,driveId,createdTime,modifiedTime,trashed",
    );
    expect(shapeOf(answer)).toEqual(shapeOf(inSharedDrive));
    expect(Object.keys(answer).sort()).toEqual(
      Object.keys(inSharedDrive).sort(),
    );
    expect(answer).not.toHaveProperty("owners");
  });

  it("Confirm a file in someone's drive is answered with the fields of the example file-in-someones-drive.json, and no drive", async () => {
    const w = await world();
    const token = await w.signIn(ACCOUNT);
    const id = await w.pick(token, "Handbook.pdf");
    const answer = await read(
      w,
      id,
      token,
      "name,mimeType,owners(emailAddress),createdTime,modifiedTime,trashed",
    );
    expect(shapeOf(answer)).toEqual(shapeOf(inSomeonesDrive));
    expect(Object.keys(answer).sort()).toEqual(
      Object.keys(inSomeonesDrive).sort(),
    );
    expect(answer).not.toHaveProperty("driveId");
  });
});
