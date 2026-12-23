// What happens when Google refuses the files or sending account: what an upload
// says for each of its reasons, and for want of a permission, for work that leaves nothing waiting in the outbox: it's reported
// once until the account is connected again, and the account asks for that.
// The calendar account's work is in google-calendar-failures.test.ts.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { connectGoogleAccount } from "@/server/actions/google-connection.ts";
import { admins, chapterSettings, members } from "@/server/db/schema.ts";
import { readBounces } from "@/server/email/bounces.ts";
import { GOOGLE_ACCOUNTS } from "@/server/google/connect.ts";
import { loadGoogleStatus } from "@/server/google/status.ts";
import {
  saveGoogleConnection,
  type GoogleAccount,
} from "@/server/google/tokens.ts";
import {
  readUpload,
  shareUpload,
  startUpload,
} from "@/server/shared-files/uploads.ts";
import { INSUFFICIENT } from "../acceptance/fake-google-scopes.ts";
import { createTestDb } from "../support/db.ts";

// Every report to error tracking, whoever made the client it went through.
const captured = vi.hoisted(() => [] as Error[]);
vi.mock("@/server/errors.ts", async (original) => ({
  ...(await original<typeof import("@/server/errors.ts")>()),
  createErrorClient: () => ({
    captureException: (e: unknown) => void captured.push(e as Error),
  }),
}));
const reports = () =>
  captured.filter((e) => /permission/i.test(e.message)).length;

let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };

/** Google gives an access token, then refuses whatever it's used for. */
const refusing = (answer: object, status = 403) =>
  (async (input: RequestInfo | URL) =>
    String(input).startsWith("https://oauth2.googleapis.com/token")
      ? Response.json({ access_token: "access" })
      : Response.json(answer, { status })) as typeof fetch;

/** One of Google's published answers for Drive. */
const published = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../support/service-answers/drive/${name}.json`, import.meta.url),
      "utf8",
    ),
  ) as object;

async function connect(account: GoogleAccount) {
  const email = `${account}@example.test`;
  await t.db
    .insert(chapterSettings)
    .values({ name: `${account}Email`, value: email })
    .onConflictDoNothing();
  await saveGoogleConnection(t.db, {
    account,
    email,
    refreshToken: `refresh-${account}`,
    scopes: GOOGLE_ACCOUNTS[account].scopes,
  });
}

async function connectAgain(account: GoogleAccount) {
  const r = await connectGoogleAccount(t.db, actor, {
    account,
    email: `${account}@example.test`,
    refreshToken: `refresh-${account}-2`,
    scopes: GOOGLE_ACCOUNTS[account].scopes,
  });
  expect(r.ok, JSON.stringify(r)).toBe(true);
}

const missingAccess = async (account: GoogleAccount) =>
  (await loadGoogleStatus(t.db))[account].missingAccess;

beforeEach(async () => {
  captured.length = 0;
  vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", randomBytes(32).toString("base64"));
  vi.stubEnv("GOOGLE_INTERNAL_CLIENT_ID", "internal-client-id");
  vi.stubEnv("GOOGLE_INTERNAL_CLIENT_SECRET", "internal-client-secret");
  vi.stubEnv("BETTER_AUTH_URL", "https://hq.example.test");
  vi.stubGlobal("fetch", refusing(INSUFFICIENT));
  t = await createTestDb();
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(admins).values({ memberId: member!.id });
  actor = { memberId: member!.id };
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await t.close();
});

const upload = () =>
  startUpload(t.db, {
    name: "Flyer.pdf",
    folderId: "folder-0123456789",
    size: 1000,
    contentType: "application/pdf",
  });

it("reports a refused file upload once until the files account is connected again", async () => {
  await connect("files");
  expect(await missingAccess("files")).toBe(false);

  expect(await upload()).toBe("reconnect");
  expect(reports()).toBe(1);
  expect(await missingAccess("files")).toBe(true);
  expect(await upload()).toBe("reconnect");
  expect(reports()).toBe(1);

  await connectAgain("files");
  expect(await missingAccess("files")).toBe(false);
  expect(await upload()).toBe("reconnect");
  expect(reports()).toBe(2);
});

it.each([
  ["error-403-drive-full", "drive-full"],
  ["error-403-shared-drive-full", "shared-drive-full"],
  ["error-403-sharing-too-fast", "too-fast"],
  ["error-403-too-fast", "too-fast"],
  ["error-403-too-fast-for-user", "too-fast"],
  ["error-429-too-fast", "too-fast"],
  ["error-403-drive-apps-turned-off", "not-allowed"],
  ["error-403-file-not-given-to-app", "folder-gone"],
  ["error-403-may-not-change-file", "folder-gone"],
  ["error-404-not-found", "folder-gone"],
  ["error-401-invalid-token", "reconnect"],
])("tells what Google's %s means for an upload: %s", async (name, problem) => {
  await connect("files");
  vi.stubGlobal("fetch", refusing(published(name), Number(name.split("-")[1])));
  expect(await upload()).toBe(problem);
});

it("says Google won't let HQ change a file whose new version it refuses, and that it's gone only when it is", async () => {
  await connect("files");
  const version = async (name: string) => {
    vi.stubGlobal(
      "fetch",
      refusing(published(name), Number(name.split("-")[1])),
    );
    return [
      await readUpload(t.db, "file-0123456789", null),
      await startUpload(t.db, {
        fileId: "file-0123456789",
        size: 1000,
        contentType: "application/pdf",
      }),
    ];
  };
  expect(await version("error-403-may-not-change-file")).toEqual([
    "cant-change",
    "cant-change",
  ]);
  expect(await version("error-404-not-found")).toEqual([
    "not-found",
    "not-found",
  ]);
});

it("says Workspace doesn't allow sharing only when it's refused for good", async () => {
  await connect("files");
  const share = (name: string) => {
    vi.stubGlobal("fetch", refusing(published(name)));
    return shareUpload(t.db, "file-0123456789");
  };
  expect(await share("error-403-may-not-change-file")).toBe("cant-share");
  expect(await share("error-403-sharing-too-fast")).toBe("too-fast");
});

it("reports a refused read of bounces once until the sending account is connected again", async () => {
  await connect("sending");
  const read = () => readBounces(t.db).catch(() => undefined);
  expect(await missingAccess("sending")).toBe(false);

  await read();
  expect(reports()).toBe(1);
  expect(await missingAccess("sending")).toBe(true);
  await read();
  expect(reports()).toBe(1);

  await connectAgain("sending");
  expect(await missingAccess("sending")).toBe(false);
  await read();
  expect(reports()).toBe(2);
});
