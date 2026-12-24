import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as sharedFilePicture } from "@/app/api/shared-files/picture/route.ts";
import { GET as blogPicture } from "@/app/blog-public/media/[name]/route.ts";
import { GET as blogPosts } from "@/app/blog-public/posts.json/route.ts";
import { POST_LIST_KEY, publicImageKey } from "@/server/blog/public-files.ts";
import { featureSwitches, members, sharedFiles } from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  putObject,
  resetStorage,
  setStorage,
} from "@/server/storage/client.ts";
import { createFakeR2 } from "../acceptance/support/fake-r2.ts";
import { createTestDb } from "../support/db.ts";

// Vercel limits an answer to 4.5 MB unless it's streamed, so as a precaution
// whatever can be larger is sent in small pieces.

const asking = vi.hoisted(() => ({ db: null as unknown, memberId: "" }));
vi.mock("next/cache", () => ({ io: async () => {} }));
vi.mock("@/server/db/index.ts", async (original) => ({
  ...(await original<typeof import("@/server/db/index.ts")>()),
  getDb: () => asking.db,
}));
vi.mock("@/server/request.ts", () => ({
  getRequestActor: async () => ({ memberId: asking.memberId }),
}));

// No two pieces are alike, so one lost or out of order would show.
const LARGE = Buffer.from(
  Uint8Array.from({ length: 5 * 1024 * 1024 }, (_, i) => i % 251),
);

let t: Awaited<ReturnType<typeof createTestDb>>;
let site: Server;

beforeEach(async () => {
  site = createServer((_, res) => {
    res.writeHead(200, { "content-type": "image/png" });
    res.end(LARGE);
  });
  await new Promise<void>((ready) => site.listen(0, "127.0.0.1", ready));
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("APP_TEST_PAGES", "1");
  vi.stubEnv(
    "LINK_TEST_ADDRESS",
    `127.0.0.1:${(site.address() as AddressInfo).port}`,
  );
  setStorage(createFakeR2().storage);
  t = await createTestDb();
  asking.db = t.db;
});

afterEach(async () => {
  vi.unstubAllEnvs();
  resetStorage();
  clearSwitchCache();
  await new Promise((closed) => site.close(closed));
  await t.close();
});

async function expectStreamed(answer: Response) {
  expect(answer.status).toBe(200);
  const pieces: Uint8Array[] = [];
  const reader = answer.body!.getReader();
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    pieces.push(r.value);
  }
  expect(Math.max(...pieces.map((p) => p.length))).toBeLessThan(1024 * 1024);
  expect(Buffer.concat(pieces).equals(LARGE)).toBe(true);
}

it("streams a shared file's full-size picture", async () => {
  await t.db
    .insert(featureSwitches)
    .values({ name: "shared-files", state: "everyone" });
  clearSwitchCache();
  const [me] = await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: "Test" })
    .returning();
  asking.memberId = me!.id;
  const url = "http://files.test/large.png";
  const [file] = await t.db
    .insert(sharedFiles)
    .values({
      key: url,
      url,
      name: "Large picture",
      title: "Large picture",
      kind: "image",
      site: "files.test",
      addedByMemberId: me!.id,
    })
    .returning();
  const answer = await sharedFilePicture(
    new Request(
      `http://hq.test/api/shared-files/picture?id=${file!.id}&size=full`,
    ),
  );
  expect(answer.headers.get("content-type")).toBe("image/png");
  await expectStreamed(answer);
});

it("streams the blog's public pictures and its post list", async () => {
  const name = `${"a".repeat(22)}.png`;
  await putObject(publicImageKey(name), LARGE, "image/png");
  await putObject(POST_LIST_KEY, LARGE, "application/json");
  await expectStreamed(
    await blogPicture(new Request("http://hq.test/"), {
      params: Promise.resolve({ name }),
    }),
  );
  await expectStreamed(await blogPosts());
});
