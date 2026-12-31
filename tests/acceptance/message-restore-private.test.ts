// A restore works from a copy of every chat, so what it prints and leaves behind
// has to hold nothing of it: only counts and the chat's ID. Cloudflare and the
// messages service are stand-ins in place of `fetch`, and the copy is a database
// made for the test.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { crc32 } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { matchCall, type CallName } from "@/lib/messages/contract.ts";
import type { Env } from "@/scripts/messages-live.ts";
import { restoreChat } from "@/scripts/messages/restore-chat.ts";

const CHAT = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const PREVIEW = "https://preview.example.test";
const SECRET = "e".repeat(40);
const NOW = new Date("2027-03-14T18:00:00Z");
const PRIVATE = [
  "Meet behind the gym",
  "Words of another chat",
  "Chat Name Nobody Should See",
];

let folder: string;
let env: Env;
let copy: () => Response;
let answers: Partial<Record<CallName, (body: never) => unknown>>;
let printed: string[];

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "restore-private-"));
  env = {
    DO: "restore",
    COPY: "previews",
    CHAT,
    TIME: "2027-03-14T09:00:00-07:00",
    HQ: PREVIEW,
    CLOUDFLARE_DEPLOY_TOKEN: "made-up-token",
    R2_ACCOUNT_ID: "made-up-account",
    MESSAGES_SECRET_DEV: SECRET,
    RUNNER_TEMP: folder,
  };
  copy = () => copyOf();
  answers = {
    "restore-counts": () => ({ messages: 1, files: 0, closed: false }),
    "restore-compare": () => ({ missing: 1, damaged: 0, rows: 2 }),
    "restore-start": () => ({ closed: true }),
    "restore-rows": () => ({ added: 1, repaired: 0 }),
    "restore-finish": () => ({ ok: true }),
    restorable: () => ({ known: true }),
    restored: () => ({ arrived: true }),
  };
  printed = [];
  for (const stream of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, stream).mockImplementation((...args) => {
      printed.push(args.map(String).join(" "));
    });
  for (const stream of [process.stdout, process.stderr])
    vi.spyOn(stream, "write").mockImplementation((chunk) => {
      printed.push(String(chunk));
      return true;
    });
  vi.stubGlobal("fetch", answer);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  rmSync(folder, { recursive: true, force: true });
});

async function answer(input: string, init: RequestInit = {}) {
  const url = new URL(input);
  if (url.host === "api.cloudflare.com") {
    if (url.pathname.endsWith("/subdomain"))
      return Response.json({ result: { subdomain: "made-up" } });
    if (url.pathname.endsWith("/namespaces"))
      return Response.json({
        result: [
          { id: "dev", script: "app-messages-dev", class: "ChapterMessages" },
        ],
      });
    return copy();
  }
  const { call } = matchCall(
    url.origin === PREVIEW ? "hq" : "service",
    init.method!,
    url.pathname,
  )!;
  const body = init.body as string | undefined;
  const said = answers[call.name]!(
    (body === undefined ? null : JSON.parse(body)) as never,
  );
  return said instanceof Response ? said : Response.json(said);
}

function zip(files: Record<string, Buffer>): Response {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0);
    about.writeUInt32LE(crc32(data), 10);
    about.writeUInt32LE(data.length, 14);
    about.writeUInt32LE(data.length, 18);
    about.writeUInt16LE(name.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    const file = [Buffer.from("PK\x03\x04"), about, Buffer.from(name), data];
    parts.push(...file);
    list.push(
      Buffer.from("PK\x01\x02\x14\0", "latin1"),
      about,
      place,
      Buffer.from(name),
    );
    at += Buffer.concat(file).length;
  }
  const names = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(names.length, 12);
  end.writeUInt32LE(at, 16);
  return new Response(Buffer.concat([...parts, names, end]));
}

/** A copy of two chats, each with words nobody outside it should see. */
function copyOf(more: Record<string, Buffer> = {}): Response {
  const file = path.join(folder, "made.sqlite");
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;
    CREATE TABLE chats (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE messages (chat_id TEXT, n INTEGER, id TEXT, kind TEXT, text TEXT);
    INSERT INTO chats VALUES ('${CHAT}', '${PRIVATE[2]}'), ('${OTHER}', 'Other');
    INSERT INTO messages VALUES ('${CHAT}', 1, 'm1', 'message', '${PRIVATE[0]}');
    INSERT INTO messages VALUES ('${OTHER}', 1, 'm2', 'message', '${PRIVATE[1]}');`);
  const files = {
    "main.sqlite": readFileSync(file),
    "main.sqlite-wal": readFileSync(`${file}-wal`),
    ...more,
  };
  db.close();
  rmSync(file);
  return zip(files);
}

/** Everything a run said, however it ended, and whether it left anything behind. */
async function outcome(): Promise<{ said: string; left: string[] }> {
  const said = await restoreChat(env, { now: NOW, pauses: [0, 0] }).catch(
    (error: unknown) =>
      error instanceof Error
        ? `${error.message}\n${error.stack ?? ""}`
        : String(error),
  );
  return {
    said: [said, ...printed].join("\n"),
    left: readdirSync(folder),
  };
}

describe("The restore, whatever way it ends", () => {
  const endings: [string, RegExp, () => void][] = [
    ["done", /is back as it was at/, () => {}],
    [
      "looked",
      /in the copy from .* Nothing was changed/,
      () => {
        env.DO = "look";
      },
    ],
    [
      "stopped because Cloudflare says the copy is incomplete",
      /Cloudflare says its copy from that time is incomplete/,
      () => {
        copy = () => copyOf({ "INCOMPLETE.txt": Buffer.from("!") });
      },
    ],
    [
      "stopped at the day's limit",
      /isn't all back yet[\s\S]*written all they may today/,
      () => {
        answers["restore-rows"] = () => ({
          added: 0,
          repaired: 0,
          until: Date.parse("2027-03-15T00:00:00Z"),
        });
      },
    ],
    [
      "failed because the service answers with an error",
      /answered "restore-rows" with 500/,
      () => {
        answers["restore-rows"] = () =>
          new Response(`oops ${PRIVATE[0]}`, { status: 500 });
      },
    ],
    [
      "failed because the service answers with something unexpected",
      /answer to "restore-rows" doesn't fit/,
      () => {
        answers["restore-rows"] = () => ({ nonsense: PRIVATE[0] });
      },
    ],
    [
      "failed because the copy can't be opened",
      /Cloudflare's copy can't be opened/,
      () => {
        copy = () => new Response("not a ZIP");
      },
    ],
  ];

  for (const [name, ends, set] of endings) {
    it(`Confirm nothing from the copy is printed or left behind when it ${name}`, async () => {
      set();
      const { said, left } = await outcome();

      expect(said, "the run ended the way this case sets up").toMatch(ends);

      for (const words of PRIVATE)
        expect(said, `"${words}" in what it said`).not.toContain(words);
      expect(said).not.toContain(OTHER);
      expect(left, "nothing is left of the copy").toEqual([]);
    });
  }

  it("Confirm a finished run's words hold the chat's ID and counts", async () => {
    const { said } = await outcome();

    expect(said).toContain(CHAT);
    expect(said).toMatch(/brought back \d+ messages?/);
  });
});

describe("The restore workflow's logs", () => {
  const text = readFileSync(".github/workflows/messages-restore.yml", "utf8");

  it("Confirm the workflow keeps no copy of the run: no cache, no debug logging, no echoing of commands", () => {
    expect(text).not.toMatch(/actions\/cache|actions\/upload-artifact/);
    expect(text).not.toMatch(/ACTIONS_STEP_DEBUG|ACTIONS_RUNNER_DEBUG/);
    expect(text).not.toMatch(/^\s*(set -[a-z]*x|.*\bsh -x|.*\bbash -x)/m);
    expect(text).not.toMatch(/\bcat\b[^\n]*(\.zip|\.sqlite)/);
  });
});
