import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cancelSharedFileUpload } from "@/server/actions/shared-files.ts";
import {
  admins,
  auditLog,
  chapterSettings,
  featureSwitches,
  members,
  sharedFiles,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { createTestDb } from "../support/db.ts";

// Cancelling an upload whose whole file already reached Drive, while Google has
// trouble of its own.

const FILES = "files@example.test";
const FOLDER = "upload-folder";
const FILE = "file-in-drive";
const NEW_DATE = "2027-02-10T20:00:00.000Z";
const sessionUrl =
  "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=1";

let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };
/** What HQ sent to the upload's address, and to the file in Drive. */
let sent: string[];
/** Google's answers to "how far did it get", in order; the last one repeats. */
let answers: number[];

beforeEach(async () => {
  t = await createTestDb();
  sent = [];
  vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  vi.stubEnv("GOOGLE_INTERNAL_CLIENT_ID", "made-up");
  vi.stubEnv("GOOGLE_INTERNAL_CLIENT_SECRET", "made-up");
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    const method = init?.method ?? "GET";
    if (url.pathname === "/token")
      return Response.json({ access_token: "made-up" });
    if (url.pathname.startsWith("/upload/")) {
      sent.push(`${method} upload`);
      if (method === "DELETE") return new Response(null, { status: 400 });
      const status = answers.length > 1 ? answers.shift()! : answers[0]!;
      return Response.json({ id: FILE }, { status });
    }
    if (url.pathname !== `/drive/v3/files/${FILE}`)
      throw new Error(`Nothing answers ${url.href}.`);
    if (method !== "GET") sent.push(`${method} file ${init!.body as string}`);
    return Response.json({
      id: FILE,
      name: "Flyer.pdf",
      mimeType: "application/pdf",
      parents: [FOLDER],
      createdTime: "2027-02-01T20:00:00.000Z",
      modifiedTime: NEW_DATE,
      appProperties: { hqUpload: "started" },
    });
  });

  await saveGoogleConnection(t.db, {
    account: "files",
    email: FILES,
    refreshToken: "made-up",
    scopes: [],
  });
  for (const [name, value] of [
    ["filesEmail", FILES],
    ["sharedFileUploadFolderId", FOLDER],
  ] as const)
    await t.db
      .insert(chapterSettings)
      .values({ name, value })
      .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
  await t.db
    .insert(featureSwitches)
    .values({ name: "shared-files", state: "everyone" })
    .onConflictDoUpdate({
      target: featureSwitches.name,
      set: { state: "everyone" },
    });
  clearSwitchCache();
  const [admin] = await t.db
    .insert(members)
    .values({ firstName: "Ada", lastName: "Admin", email: "ada@example.test" })
    .returning({ id: members.id });
  await t.db.insert(admins).values({ memberId: admin!.id });
  actor = { memberId: admin!.id };
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  clearSwitchCache();
  await t.close();
});

const cancel = () => cancelSharedFileUpload(t.db, actor, { sessionUrl });

it("moves a finished upload to the trash when Google fails once and then answers", async () => {
  answers = [500, 200];
  expect(await cancel()).toMatchObject({
    ok: true,
    data: { status: "cancelled" },
  });
  expect(sent).toEqual([
    "PUT upload",
    "DELETE upload",
    "PUT upload",
    `PATCH file ${JSON.stringify({ trashed: true })}`,
  ]);
});

it("records a finished new version when Google fails once and then answers", async () => {
  const [file] = await t.db
    .insert(sharedFiles)
    .values({
      key: `drive:${FILE}`,
      url: `https://drive.google.com/file/d/${FILE}/view`,
      name: "Flyer",
      title: "Flyer.pdf",
      kind: "pdf",
      site: "drive.google.com",
      driveFileId: FILE,
      fileModifiedAt: new Date("2027-02-01T20:00:00.000Z"),
      addedByMemberId: actor.memberId,
      uploaded: true,
      slug: "flyer",
    })
    .returning({ id: sharedFiles.id });
  answers = [500, 200];
  expect(await cancel()).toMatchObject({
    ok: true,
    data: { status: "updated" },
  });
  const [listed] = await t.db
    .select({ at: sharedFiles.fileModifiedAt })
    .from(sharedFiles)
    .where(eq(sharedFiles.id, file!.id));
  expect(listed!.at).toEqual(new Date(NEW_DATE));
  const entries = await t.db
    .select({ recordId: auditLog.recordId })
    .from(auditLog)
    .where(eq(auditLog.recordType, "shared-file"));
  expect(entries).toEqual([{ recordId: file!.id }]);
  expect(sent).not.toContainEqual(expect.stringContaining("PATCH"));
});

it.each([
  ["throughout", [500]],
  ["on the last question", [308, 503]],
])(
  "says Google isn't answering when it fails %s, and still ends the upload",
  async (_, given) => {
    answers = given;
    expect(await cancel()).toMatchObject({
      ok: true,
      data: { status: "google-unavailable" },
    });
    expect(sent).toEqual(["PUT upload", "DELETE upload", "PUT upload"]);
  },
);
