// Acceptance tests for the mock of Cloudflare R2. These are Vitest integration
// tests (PGlite). HQ's own code talks to the mock the way it does on the dev
// site, the browser's part goes to the mock as HQ's own address hands it on,
// and any call that gets past it fails.
import { addSeconds } from "date-fns";
import { afterEach, describe, expect, it, vi } from "vitest";
import { now, pinClock, unpinClock } from "../../server/clock.ts";
import type { Database } from "../../server/db/index.ts";
import { createMocks, type Mocks } from "../../server/mocks/index.ts";
import { mockSettings } from "../../server/mocks/settings.ts";
import {
  deleteObject,
  getObject,
  listKeys,
  objectSize,
  putObject,
  readObjectStart,
  signDownload,
  signUpload,
} from "../../server/storage/client.ts";
import { createTestDb } from "../support/db.ts";

// This server's mocks, on the test's database in place of the app's.
const onHand = vi.hoisted(() => ({ mocks: null as unknown }));
vi.mock("../../server/mocks/here.ts", () => ({
  hqMocks: () => onHand.mocks,
}));

const HQ = "http://localhost:3000";
const LOST = "https://connection-lost.invalid/";
const FILE = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
const TYPE = "image/png";

const open: { close: () => Promise<void> }[] = [];
let network: ReturnType<typeof vi.fn> | undefined;
afterEach(async () => {
  unpinClock();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  while (open.length) await open.pop()!.close();
  // Nothing HQ or the mock did may have reached the network.
  if (network) expect(network).not.toHaveBeenCalled();
});

/** HQ with its storage in the mock. */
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
  const mocks: Mocks = createMocks({
    db: () => db,
    callHQ: async () => new Response(null, { status: 200 }),
    pause: async () => {},
  });
  open.push({ close: mocks.settled });
  onHand.mocks = mocks;
  network = vi.fn(async (): Promise<Response> => {
    throw new Error("A call left HQ.");
  });
  vi.stubGlobal("fetch", network);

  const later = (seconds: number) => pinClock(addSeconds(now(), seconds));
  /** What a page on HQ does with an address HQ gave it. */
  const browser = (
    address: string,
    {
      body,
      type = TYPE,
      origin = HQ,
    }: {
      body?: Uint8Array<ArrayBuffer>;
      type?: string;
      origin?: string;
    } = {},
  ) => {
    expect(address.startsWith("/test/mocks/outside/")).toBe(true);
    return mocks.fromBrowser(
      new Request(`${HQ}${address}`, {
        method: body ? "PUT" : "GET",
        headers: {
          origin,
          ...(body && {
            "content-type": type,
            "content-length": String(body.length),
          }),
        },
        body,
      }),
    );
  };
  const link = async (key: string) =>
    (await signUpload(key, FILE.length, TYPE)).url;
  const lost = (answer: Response) => {
    expect(answer.status).toBe(307);
    expect(answer.headers.get("location")).toBe(LOST);
  };
  const code = async (answer: Response) => {
    const xml = await answer.text();
    expect(xml).toMatch(/<Message>[^<]+<\/Message>/);
    return [answer.status, /<Code>(\w+)<\/Code>/.exec(xml)?.[1]];
  };

  return { mocks, later, browser, link, lost, code };
}

describe("the mock of the storage for photos and files", () => {
  it("Confirm a file the browser uploads to HQ's signed link can be read, shown, listed and deleted", async () => {
    const w = await world();
    const { url, bucket } = await signUpload("photos/a b.png", 8, TYPE);
    expect((await w.browser(url, { body: FILE })).status).toBe(200);

    expect(await w.mocks.r2.files()).toEqual([
      {
        bucket,
        key: "photos/a b.png",
        type: TYPE,
        size: 8,
        at: expect.any(Date),
      },
    ]);
    expect(await objectSize(bucket, "photos/a b.png")).toBe(8);
    expect(await readObjectStart(bucket, "photos/a b.png", 3)).toEqual(
      FILE.slice(0, 3),
    );
    const shown = await w.browser(
      await signDownload(bucket, "photos/a b.png"),
    );
    expect(shown.status).toBe(200);
    expect(new Uint8Array(await shown.arrayBuffer())).toEqual(FILE);
    expect((await listKeys()).keys).toEqual(["photos/a b.png"]);

    await deleteObject(bucket, "photos/a b.png");
    await deleteObject(bucket, "photos/a b.png");
    expect(await getObject(bucket, "photos/a b.png")).toBeNull();
    expect(await objectSize(bucket, "photos/a b.png")).toBeNull();
    expect(await w.mocks.r2.read("photos/a b.png")).toBeNull();
  });

  it("Confirm another size, another type or a changed link is refused as a wrong signature, and stores nothing", async () => {
    const w = await world();
    const url = await w.link("a.png");
    for (const answer of [
      await w.browser(url, { body: new Uint8Array(9) }),
      await w.browser(url, { body: FILE, type: "application/pdf" }),
      await w.browser(url.replace("a.png", "b.png"), { body: FILE }),
    ]) {
      expect(await w.code(answer)).toEqual([403, "SignatureDoesNotMatch"]);
    }
    expect(await w.mocks.r2.files()).toEqual([]);
  });

  it("Confirm the browser sees only a broken connection for an expired link, another origin or an address the storage doesn't list", async () => {
    const w = await world();
    const url = await w.link("a.png");
    w.lost(
      await w.browser(url, {
        body: FILE,
        origin: "https://elsewhere.example.test",
      }),
    );
    for (const failure of ["address-not-listed", "link-expired"] as const) {
      await w.mocks.setFailure("r2", failure);
      w.lost(await w.browser(url, { body: FILE }));
    }
    await w.mocks.setFailure("r2", null);
    // An upload link is good for 15 minutes.
    w.later(16 * 60);
    w.lost(await w.browser(url, { body: FILE }));
    expect(await w.mocks.r2.files()).toEqual([]);
  });

  it("Confirm a second write to one name within a second is refused, and goes through afterwards", async () => {
    const w = await world();
    await putObject("a.png", FILE, TYPE);
    await expect(putObject("a.png", FILE, TYPE)).rejects.toThrow("429");
    await putObject("b.png", FILE, TYPE);
    w.later(1);
    await putObject("a.png", new Uint8Array([9]), TYPE);
    expect(await w.mocks.r2.read("a.png")).toEqual(new Uint8Array([9]));
  });

  it("Confirm HQ meets each refusal of the storage as it would the real one", async () => {
    const w = await world();
    const { bucket } = await putObject("a.png", FILE, TYPE);
    for (const [failure, status] of [
      ["key-refused", "401"],
      ["not-allowed", "403"],
      ["too-many", "429"],
      ["down", "500"],
      ["unavailable", "503"],
    ] as const) {
      await w.mocks.setFailure("r2", failure);
      await expect(getObject(bucket, "a.png"), failure).rejects.toThrow(status);
    }
    await w.mocks.setFailure("r2", "bucket-missing");
    expect(await getObject(bucket, "a.png")).toBeNull();
    await expect(listKeys()).rejects.toThrow("404");
  });

  it("Confirm an upload can be cut off, refused, lost on the way back or turn up late", async () => {
    const w = await world();
    for (const [failure, status, name] of [
      ["cut-off", 400, "IncompleteBody"],
      ["signature-refused", 403, "SignatureDoesNotMatch"],
    ] as const) {
      await w.mocks.setFailure("r2", failure);
      const answer = await w.browser(await w.link("a.png"), { body: FILE });
      expect(await w.code(answer)).toEqual([status, name]);
    }
    expect(await w.mocks.r2.files()).toEqual([]);

    await w.mocks.setFailure("r2", "answer-lost", { times: 1 });
    w.lost(await w.browser(await w.link("kept.png"), { body: FILE }));
    expect(await w.mocks.r2.read("kept.png")).toEqual(FILE);

    await w.mocks.setFailure("r2", "arrives-late", { times: 1 });
    const late = await w.browser(await w.link("late.png"), { body: FILE });
    expect(late.status).not.toBe(200);
    expect(await w.mocks.r2.read("late.png")).toBeNull();
    w.later(61);
    expect(await w.mocks.r2.read("late.png")).toEqual(FILE);
  });

  it("Confirm HQ lists every name when the storage answers in several pages", async () => {
    const w = await world();
    const names = ["a.png", "b.png", "c.png", "d.png", "e.png"];
    for (const name of names) await putObject(name, FILE, TYPE);
    await w.mocks.setFailure("r2", "list-in-pages");
    const asked = vi.spyOn(w.mocks, "fetch");

    expect((await listKeys()).keys.sort()).toEqual(names);
    expect(asked.mock.calls.length).toBeGreaterThan(1);
  });

  it("Confirm the address for browsers answers 404 where the mocks are off, and the content security policy doesn't change", async () => {
    await world();
    const { url } = await signUpload("a.png", FILE.length, TYPE);
    const route = [
      "../../app/test/mocks/outside",
      "[...path]",
      "route.ts",
    ].join("/");
    const { GET } = (await import(/* @vite-ignore */ route)) as {
      GET: (request: Request, context: unknown) => Promise<Response>;
    };
    vi.stubEnv("APP_MOCKS", "");
    const off = await GET(new Request(`${HQ}${url}`), {
      params: Promise.resolve({
        path: new URL(url, HQ).pathname.split("/").slice(4),
      }),
    });
    expect(off.status).toBe(404);

    const policy = async (env: Record<string, string>) => {
      for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
      vi.resetModules();
      const { contentSecurityPolicy } = await import("../../server/csp.ts");
      return contentSecurityPolicy();
    };
    const live = await policy({ VERCEL_ENV: "production" });
    expect(live).toContain("https://*.r2.cloudflarestorage.com");
    expect(live).not.toContain("/test/");
    expect(await policy({ VERCEL_ENV: "", APP_MOCKS: "1" })).toBe(live);
  });
});
