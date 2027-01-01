import { symmetricEncrypt } from "better-auth/crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { finishApproval } from "../../server/google/approval.ts";
import { tradeMembersCode } from "../../server/google/members-code.ts";
import { revokeGoogleCalendar } from "../../server/google/revoke.ts";
import { googleSignInUser } from "../../server/google/sign-in.ts";
import {
  readDriveFile,
  readSignedInAddress,
  shareWithAnyone,
} from "../../server/shared-files/drive.ts";
import { isPublicCalendar } from "../../server/subscribed-calendars.ts";

// Every call to Google goes through one helper, googleFetch in
// server/google/client.ts, which makes the address with googleUrl and refuses
// to reach the real Google from a server running test pages. A hand-written
// fetch skips that guard, so a test server with no fake Google set up would
// call the real one.

const SERVER = path.join(import.meta.dirname, "../../server");

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "mocks" ? [] : tsFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/** Without comments, which may name a host or a call without making one. */
const code = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

// The helper itself, and the two files another branch is changing (they
// move over to the helper once it lands).
const ALLOWED = new Set([
  "google/client.ts",
  "google/busy-times.ts",
  "google/member-calendar.ts",
  // Read a link a member pasted, whatever its host, and only recognise Drive's.
  "links/reader.ts",
  // Read Google's public status pages, which the guard has no fake for.
  "services/status-pages.ts",
]);

const GOOGLE_HOST =
  /googleapis\.com|accounts\.google\.com|calendar\.google\.com|google\.com|\bgoogleUrl\b/;
const DIRECT_CALL = /\boutsideFetch\b(?!.*\bimport\b)|(?<![.\w])fetch\s*\(/;

describe("the files that talk to Google", () => {
  it("call it only through googleFetch, never with fetch or outsideFetch", () => {
    const direct = tsFiles(SERVER)
      .map((file) => path.relative(SERVER, file).replaceAll("\\", "/"))
      .filter((name) => !ALLOWED.has(name))
      .filter((name) => {
        const source = code(readFileSync(path.join(SERVER, name), "utf8"))
          .split("\n")
          .filter((line) => !/^\s*import\b/.test(line))
          .join("\n");
        return GOOGLE_HOST.test(source) && DIRECT_CALL.test(source);
      });
    expect(direct).toEqual([]);
  });
});

describe("a server running test pages, with no fake Google and no mocks", () => {
  const google = vi.fn(async () => new Response("{}"));
  const SECRET = "test-secret-for-google-0123456789abcdef0123456789";
  const REFUSED = /^This server runs test pages/;

  beforeEach(() => {
    google.mockClear();
    vi.stubGlobal("fetch", google);
    vi.stubEnv("APP_TEST_PAGES", "1");
    vi.stubEnv("GOOGLE_TEST_URL", "");
    vi.stubEnv("APP_MOCKS", "");
    vi.stubEnv("APP_STAND_IN", "");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("BETTER_AUTH_SECRET", SECRET);
    vi.stubEnv("GOOGLE_MEMBERS_CLIENT_ID", "client");
    vi.stubEnv("GOOGLE_MEMBERS_CLIENT_SECRET", "secret");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  // Some of these catch what goes wrong and answer "unavailable", null or
  // false, so what shows the guard did its job is that nothing went out.
  const neverCalled = () => expect(google).not.toHaveBeenCalled();

  it("doesn't look up who signed in", async () => {
    await expect(googleSignInUser("at")).rejects.toThrow(REFUSED);
    neverCalled();
  });

  it("doesn't tell Google to revoke a calendar connection", async () => {
    const token = await symmetricEncrypt({ key: SECRET, data: "refresh" });
    const handler = revokeGoogleCalendar();
    await expect(
      handler({
        db: {} as never,
        payload: { connectionId: "c1", token },
        step: (_name: string, fn: () => Promise<unknown>) => fn(),
      } as never),
    ).rejects.toThrow(REFUSED);
    neverCalled();
  });

  it("doesn't trade a member's code for tokens", async () => {
    await expect(
      tradeMembersCode({
        code: "code",
        redirectURI: "http://localhost:3000/callback",
        codeVerifier: "verifier",
      }),
    ).rejects.toThrow(REFUSED);
    neverCalled();
  });

  it("doesn't trade an approval's code for tokens", async () => {
    await finishApproval({
      account: "sending",
      address: "hq@example.com",
      clientId: "client",
      clientSecret: "secret",
      code: "code",
    });
    neverCalled();
  });

  it("doesn't read a Drive file", async () => {
    expect(await readDriveFile("file-id", { token: "t" })).toBe("unavailable");
    neverCalled();
  });

  it("doesn't ask who a token signs in", async () => {
    expect(await readSignedInAddress("t")).toBeNull();
    neverCalled();
  });

  it("doesn't share a Drive file with anyone", async () => {
    expect(await shareWithAnyone("file-id", "t")).toBe(false);
    neverCalled();
  });

  it("doesn't ask whether a calendar is public", async () => {
    expect(await isPublicCalendar("someone@example.com")).toBeNull();
    neverCalled();
  });
});
