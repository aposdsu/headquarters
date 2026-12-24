// What HQ tells a member about a pasted Google file: its name, and only when
// not everyone can open it and HQ can read it. Vitest + PGlite, with a made-up
// Google Drive and the example web (link-test-pages.ts).
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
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
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  accounts,
  featureSwitches,
  members,
  signInMethods,
} from "@/server/db/schema.ts";
import { createTestDb } from "../support/db.ts";
import { startLinkPages, type LinkPages } from "./link-test-pages.ts";

// Who is signed in is each test's own choice.
const app = vi.hoisted(() => ({
  db: undefined as unknown,
  actor: null as { memberId: string } | null,
}));
vi.mock("@/server/db/index.ts", () => ({ getDb: () => app.db }));
vi.mock("@/server/actions/actor.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/actions/actor.ts")>()),
  getActor: async () => app.actor,
}));

vi.mock("@/server/request.ts", async (importOriginal) => {
  const { loadAccess } = await import("@/server/permissions/check.ts");
  return {
    ...(await importOriginal<typeof import("@/server/request.ts")>()),
    getRequestAccess: async () =>
      app.actor
        ? loadAccess(
            app.db as Parameters<typeof loadAccess>[0],
            app.actor.memberId,
          )
        : null,
  };
});

const ORIGIN = "http://localhost:3000";
const NAME = "Chapter budget 2027";

type File = {
  /** Whether a signed-out visitor gets the page or is asked to sign in. */
  visitor: "open" | "sign-in" | "error";
  /** What the Drive API answers. */
  api: number;
};
const files = new Map<string, File>();
let asked = 0;
let drive: Server;
let pages: LinkPages;
let close: (() => Promise<void>) | undefined;

beforeAll(async () => {
  pages = await startLinkPages();
  drive = createServer((req, res) => {
    asked += 1;
    const url = new URL(req.url ?? "/", "http://drive.test");
    const api = /^\/drive\/v3\/files\/([\w-]+)$/.exec(url.pathname);
    const id = api?.[1] ?? /\/d\/([\w-]+)/.exec(url.pathname)?.[1];
    const file = id ? files.get(id) : undefined;
    if (api) {
      res.writeHead(file?.api ?? 404, { "content-type": "application/json" });
      return void res.end(
        JSON.stringify(
          file?.api === 200
            ? { name: NAME, mimeType: "application/vnd.google-apps.document" }
            : { error: {} },
        ),
      );
    }
    if (file?.visitor === "sign-in") {
      res.writeHead(302, {
        location: "https://accounts.google.com/ServiceLogin?continue=x",
      });
      return void res.end();
    }
    res.writeHead(file?.visitor === "open" ? 200 : 503, {
      "content-type": "text/html",
    });
    res.end("<html><head><title>Drive page</title></head></html>");
  });
  await new Promise<void>((ok) => drive.listen(0, "127.0.0.1", ok));
});
afterAll(async () => {
  await pages.close();
  drive.closeAllConnections();
  await new Promise((done) => drive.close(done));
});

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
  vi.stubEnv("APP_TEST_PAGES", "1");
  vi.stubEnv("LINK_TEST_ADDRESS", pages.address);
  const { port } = drive.address() as AddressInfo;
  vi.stubEnv("GOOGLE_TEST_URL", `http://127.0.0.1:${port}`);
  vi.stubEnv("GOOGLE_API_KEY", "made-up-api-key");
  files.clear();
  asked = 0;
});
afterEach(async () => {
  app.actor = null;
  vi.unstubAllEnvs();
  clearSwitchCache();
  await close?.();
  close = undefined;
});

async function world(messages: "everyone" | "off" = "everyone") {
  const t = await createTestDb();
  close = t.close;
  app.db = t.db;
  await t.db
    .insert(featureSwitches)
    .values({ name: "messages", state: messages });
  clearSwitchCache();
  const email = "pat@example.test";
  const accountId = "made-up-account";
  await t.db
    .insert(accounts)
    .values({ id: accountId, name: "Pat Stone", email });
  await t.db.insert(signInMethods).values({
    id: "made-up-sign-in",
    accountId,
    providerId: "credential",
    userId: accountId,
    password: "never-signs-in",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const [{ id }] = await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: "Stone", email, accountId })
    .returning({ id: members.id });
  app.actor = { memberId: id };
}

function doc(file: File, id = "1madeUpDocumentId00000000") {
  files.set(id, file);
  return `https://docs.google.com/document/d/${id}/edit`;
}

async function ask(body: unknown, origin: string | null = ORIGIN) {
  const at = "../../app/api/messages/google-file/route.ts";
  const { POST } = (await import(/* @vite-ignore */ at)) as {
    POST: (request: Request) => Promise<Response>;
  };
  return POST(
    new Request(`${ORIGIN}/api/messages/google-file`, {
      method: "POST",
      headers: {
        ...(origin && { origin }),
        "x-forwarded-host": new URL(ORIGIN).host,
        "content-type": "application/json",
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

async function answer(address: string) {
  const response = await ask({ address });
  expect(response.status, address).toBe(200);
  return response.json();
}

const PRIVATE: File = { visitor: "sign-in", api: 200 };

describe("The name of a pasted Google file", () => {
  it("Confirm a private file HQ can read is answered with its name", async () => {
    await world();
    expect(await answer(doc(PRIVATE))).toEqual({ name: NAME });
  });

  it("Confirm there's no name when anyone can open it, HQ can't read it or Google doesn't answer", async () => {
    await world();
    for (const [what, file] of [
      ["anyone can open it", { visitor: "open", api: 200 }],
      ["HQ can't read it", { visitor: "sign-in", api: 404 }],
      ["Google doesn't answer", { visitor: "error", api: 503 }],
    ] as const) {
      expect(await answer(doc(file)), what).toEqual({ name: null });
    }
  });

  it("Confirm an address that isn't a Drive file gets no name, and HQ doesn't visit it", async () => {
    await world();
    const before = pages.connections();
    for (const address of [
      "http://news.test/article",
      "https://docs.google.com/",
      "not an address",
    ]) {
      expect(await answer(address), address).toEqual({ name: null });
    }
    expect(pages.connections()).toBe(before);
    expect(asked).toBe(0);
  });

  it("Confirm someone signed out, another site, a switched-off feature and a bad body are refused without asking Google", async () => {
    await world();
    const address = doc(PRIVATE);
    const refused = async (status: number, response: Response) => {
      expect(response.status).toBe(status);
      expect(await response.text()).not.toContain(NAME);
    };
    for (const origin of ["https://elsewhere.example.org", null]) {
      await refused(403, await ask({ address }, origin));
    }
    for (const body of ["not json", {}, { address: 5 }, "null"]) {
      await refused(400, await ask(body));
    }
    app.actor = null;
    await refused(401, await ask({ address }));
    expect(asked).toBe(0);
  });

  it("Confirm with the messages switch off the address isn't found", async () => {
    await world("off");
    const response = await ask({ address: doc(PRIVATE) });
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain(NAME);
    expect(asked).toBe(0);
  });
});
