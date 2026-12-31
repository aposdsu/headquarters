// Acceptance tests for the check of what Google Drive answers when a
// link-shared file is asked for with the internal project's API key: the same
// request the daily shared-file check will make. A person runs it against the
// real Google and pastes its lines where anyone can read them, so the lines
// must never name the file, the key or a person. Google here is a fake fetcher.
//
// The interface these tests build to (written before the code):
//   server/shared-files/key-check.ts
//     checkDriveKey(link, { key: string | undefined, fetcher?: typeof fetch })
//       -> Promise<{ ok: boolean; lines: string[] }>
//     It reads the link with driveFileId and asks with readDriveFile (drive.ts).
//     lines: whether a resource key was sent, Google's HTTP status, Google's
//       error reason (error.errors[0].reason, else error.status), and for a
//       file its mimeType and whether it is trashed, has an owner's address,
//       is in a shared drive and has a last-changed time. Each yes/no line ends
//       ": yes" or ": no". The last line is "The app would read this as: " then
//       "open", "not found" or "Google didn't say".
//     ok: true when Google gave an answer to record (200 or 404), else false.
//   scripts/drive-key-check.ts, run as `pnpm drive:check "<link>"`: prints the
//     lines and exits 0 when ok, else 1.
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

// Keep the request going to Google's own address, whatever this shell has set.
beforeEach(() => {
  vi.stubEnv("APP_TEST_PAGES", "");
  vi.stubEnv("GOOGLE_TEST_URL", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const KEY = "AIzaTestKey_0123456789abcdefghij";
const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz012345";
const RESOURCE_KEY = "0-RsRcKeY9876543210";
const LINK = `https://drive.google.com/file/d/${ID}/view?usp=sharing&resourcekey=${RESOURCE_KEY}`;
const PLAIN_LINK = `https://docs.google.com/document/d/${ID}/edit`;
const NAME = "Spring budget for Jordan Rivera";
const EMAIL = "jordan.rivera@example.org";
const PDF = "application/pdf";
const DOC = "application/vnd.google-apps.document";

const FILE = {
  name: NAME,
  mimeType: PDF,
  resourceKey: RESOURCE_KEY,
  owners: [{ emailAddress: EMAIL }],
  createdTime: "2026-09-01T10:00:00.000Z",
  modifiedTime: "2026-12-10T15:30:00.000Z",
  trashed: false,
};

/** Google's refusal, whose free text quotes things that must not be repeated. */
const refusal = (code: number, reason: string | null, status?: string) => {
  const message = `File not found: ${ID}. Key ${KEY}, resource key ${RESOURCE_KEY}, user ${EMAIL}, "${NAME}".`;
  return {
    error: {
      code,
      message,
      ...(status ? { status } : {}),
      ...(reason ? { errors: [{ reason, message }] } : {}),
    },
  };
};

type Call = { url: URL; method: string; headers: Headers };

/** A fake Google that gives one answer, or none at all, and notes each request. */
function fakeGoogle(answer: { status: number; body: unknown } | "silent") {
  const calls: Call[] = [];
  const fetcher = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const request = new Request(input, init);
    calls.push({
      url: new URL(request.url),
      method: request.method,
      headers: request.headers,
    });
    if (answer === "silent")
      throw new TypeError(`fetch failed for ${request.url} (${EMAIL})`);
    return Response.json(answer.body, { status: answer.status });
  }) as typeof fetch;
  return { calls, fetcher };
}

async function check(
  answer: Parameters<typeof fakeGoogle>[0],
  link: string = LINK,
  key: string | null = KEY,
) {
  const { checkDriveKey } = await load(
    "@root/server/shared-files/key-check.ts",
  );
  const google = fakeGoogle(answer);
  const result: { ok: boolean; lines: string[] } = await checkDriveKey(link, {
    key: key ?? undefined,
    fetcher: google.fetcher,
  });
  return { ...result, calls: google.calls, text: result.lines.join("\n") };
}

/** The one line about `subject`. */
function line(lines: string[], subject: RegExp): string {
  const found = lines.filter((l) => subject.test(l));
  expect(found, `one line about ${subject} in:\n${lines.join("\n")}`).toEqual([
    expect.any(String),
  ]);
  return found[0];
}

const RESOURCE = /resource key/i;
const TRASHED = /trashed/i;
const OWNER = /owner/i;
const SHARED_DRIVE = /shared drive/i;
const CHANGED = /changed/i;
const YES = /: yes$/;
const NO = /: no$/;

describe("Checking what Drive answers to the API key", () => {
  it("Confirm a link-shared file is asked for with the key and resource key, and its details are reported as open", async () => {
    const shared = await check({ status: 200, body: FILE });

    expect(shared.calls).toHaveLength(1);
    const [call] = shared.calls;
    expect(call.method).toBe("GET");
    expect(call.url.origin + call.url.pathname).toBe(
      `https://www.googleapis.com/drive/v3/files/${ID}`,
    );
    expect(call.url.searchParams.get("key")).toBe(KEY);
    expect(call.headers.get("X-Goog-Drive-Resource-Keys")).toBe(
      `${ID}/${RESOURCE_KEY}`,
    );
    expect(call.headers.get("Authorization")).toBeNull();

    expect(shared.ok).toBe(true);
    expect(line(shared.lines, RESOURCE)).toMatch(YES);
    expect(line(shared.lines, /status/i)).toContain("200");
    expect(shared.text).toContain(PDF);
    expect(line(shared.lines, TRASHED)).toMatch(NO);
    expect(line(shared.lines, OWNER)).toMatch(YES);
    expect(line(shared.lines, SHARED_DRIVE)).toMatch(NO);
    expect(line(shared.lines, CHANGED)).toMatch(YES);
    expect(shared.lines.at(-1)).toBe("The app would read this as: open");

    // A link with no resource key, to a shared drive file Google says less about.
    const bare = await check(
      {
        status: 200,
        body: { name: NAME, mimeType: DOC, driveId: "0AShArEdDrIvE" },
      },
      PLAIN_LINK,
    );
    expect(bare.calls[0].headers.get("X-Goog-Drive-Resource-Keys")).toBeNull();
    expect(line(bare.lines, RESOURCE)).toMatch(NO);
    expect(bare.text).toContain(DOC);
    expect(line(bare.lines, TRASHED)).toMatch(NO);
    expect(line(bare.lines, OWNER)).toMatch(NO);
    expect(line(bare.lines, SHARED_DRIVE)).toMatch(YES);
    expect(line(bare.lines, CHANGED)).toMatch(NO);
    expect(bare.lines.at(-1)).toBe("The app would read this as: open");
  });

  it("Confirm a trashed file is reported as trashed, with what Google still told, and read as not found", async () => {
    const trashed = await check({
      status: 200,
      body: { ...FILE, trashed: true },
    });
    expect(trashed.ok).toBe(true);
    expect(line(trashed.lines, /status/i)).toContain("200");
    expect(trashed.text).toContain(PDF);
    expect(line(trashed.lines, TRASHED)).toMatch(YES);
    expect(line(trashed.lines, OWNER)).toMatch(YES);
    expect(line(trashed.lines, CHANGED)).toMatch(YES);
    expect(trashed.lines.at(-1)).toBe("The app would read this as: not found");
  });

  it("Confirm a private file's 404 is reported with Google's reason and read as not found", async () => {
    const hidden = await check({
      status: 404,
      body: refusal(404, "notFound"),
    });
    expect(hidden.ok).toBe(true);
    expect(line(hidden.lines, RESOURCE)).toMatch(YES);
    expect(line(hidden.lines, /status/i)).toContain("404");
    expect(hidden.text).toContain("notFound");
    expect(hidden.lines.at(-1)).toBe("The app would read this as: not found");
  });

  it("Confirm a refused key is reported with Google's reason and records nothing about the file", async () => {
    const refused = await check({
      status: 403,
      body: refusal(403, "accessNotConfigured", "PERMISSION_DENIED"),
    });
    expect(refused.ok).toBe(false);
    expect(line(refused.lines, /status/i)).toContain("403");
    expect(refused.text).toContain("accessNotConfigured");
    expect(refused.lines.at(-1)).toBe(
      "The app would read this as: Google didn't say",
    );

    // Without a list of reasons, Google's error status is the reason.
    const invalid = await check({
      status: 400,
      body: refusal(400, null, "INVALID_ARGUMENT"),
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.text).toContain("400");
    expect(invalid.text).toContain("INVALID_ARGUMENT");
    expect(invalid.lines.at(-1)).toBe(
      "The app would read this as: Google didn't say",
    );
  });

  it("Confirm no answer, or an error on Google's side, is reported as Google not saying", async () => {
    const silent = await check("silent");
    expect(silent.calls).toHaveLength(1);
    expect(silent.ok).toBe(false);
    expect(line(silent.lines, RESOURCE)).toMatch(YES);
    expect(silent.lines.at(-1)).toBe(
      "The app would read this as: Google didn't say",
    );

    const broken = await check({
      status: 503,
      body: refusal(503, "backendError"),
    });
    expect(broken.ok).toBe(false);
    expect(broken.text).toContain("503");
    expect(broken.lines.at(-1)).toBe(
      "The app would read this as: Google didn't say",
    );
  });

  it("Confirm nothing is asked without a key or for a link that isn't a Drive file, and the lines say why", async () => {
    const answer = { status: 200, body: FILE };

    const noKey = await check(answer, LINK, "");
    const unset = await check(answer, LINK, null);
    for (const result of [noKey, unset]) {
      expect(result.calls).toHaveLength(0);
      expect(result.ok).toBe(false);
      expect(result.text).toContain("GOOGLE_API_KEY");
    }

    for (const link of [
      `https://example.org/file/d/${ID}/view`,
      "https://drive.google.com/drive/my-drive",
      "not a link",
    ]) {
      const other = await check(answer, link);
      expect(other.calls, link).toHaveLength(0);
      expect(other.ok, link).toBe(false);
      expect(other.text, link).toMatch(/not a (Google )?Drive/i);
      expect(other.text, link).not.toContain(ID);
    }
  });

  it("Confirm the lines never give the key, the file's id, resource key or name, an email address or Google's message", async () => {
    const answers: Parameters<typeof fakeGoogle>[0][] = [
      { status: 200, body: FILE },
      { status: 200, body: { ...FILE, trashed: true } },
      { status: 404, body: refusal(404, "notFound") },
      { status: 403, body: refusal(403, "forbidden", "PERMISSION_DENIED") },
      { status: 500, body: refusal(500, null) },
      // An answer HQ doesn't understand.
      { status: 200, body: { owners: FILE.owners, id: ID, title: NAME } },
      "silent",
    ];
    for (const answer of answers) {
      const { lines, text } = await check(answer);
      expect(lines.length).toBeGreaterThan(0);
      for (const secret of [KEY, ID, RESOURCE_KEY, NAME, EMAIL])
        expect(text).not.toContain(secret);
      expect(text).not.toContain("@");
      expect(text).not.toContain("File not found");
    }
  });

  it("Confirm `pnpm drive:check` with nothing to check says what is missing and exits with 1", async () => {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const env = { ...process.env };
    delete env.GOOGLE_API_KEY;
    const run = spawnSync(
      process.execPath,
      [
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        "scripts/drive-key-check.ts",
      ],
      { cwd: root, env, encoding: "utf8", timeout: 20_000 },
    );
    expect(run.stdout + run.stderr).toMatch(
      /GOOGLE_API_KEY|drive:check|not a (Google )?Drive/i,
    );
    expect(run.status).toBe(1);

    const pkg = JSON.parse(await readFile(`${root}package.json`, "utf8"));
    expect(pkg.scripts["drive:check"]).toMatch(/scripts\/drive-key-check\.ts/);
  });
});
