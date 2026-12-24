// Acceptance tests for HQ's part in restoring one chat: the routes the restore
// asks whether HQ has the chat and for the chat's state, and the workflow that
// runs it. The service is the
// stand-in, in place of `fetch`, and the database is PGlite.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callNamed, callPath, type CallBody } from "@/lib/messages/contract.ts";
import { signCall } from "@/lib/messages/sign.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { startChat } from "@/server/actions/messages.ts";
import type { Database } from "@/server/db/index.ts";
import {
  accounts,
  auditLog,
  chapterSettings,
  chats,
  featureSwitches,
  members,
  signInMethods,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadChatState } from "@/server/messages/state.ts";
import { createTestDb } from "../support/db.ts";

const app = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/server/db/index.ts", () => ({ getDb: () => app.db }));

// What HQ does after it has answered. A test waits for it before it ends.
const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: (work: Promise<unknown>) => void background.push(work),
}));

const ORIGIN = "http://localhost:3000";
const SERVICE = "https://messages.test";
const PATH = "/api/messages/restored";
const CHAT_NAME = "Made Up Secret Plans";
/** 9:00 AM on March 14 in Chicago. */
const RESTORED_TO = Date.parse("2026-03-14T14:00:00Z");
const SUMMARY = "Restored a chat to 9:00 AM on Mar 14";
const OPENED = "Opened a chat again after a restore that stopped";

let close: (() => Promise<void>) | undefined;

beforeEach(() => {
  // A run with every switch forced on would hide what these tests set.
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-0123456789-abcdefghijklmnop");
  vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
  vi.stubEnv("MESSAGES_URL", SERVICE);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  vi.stubEnv("MESSAGES_SECRET_NEXT", undefined);
});

afterEach(async () => {
  while (background.length) await Promise.all(background.splice(0));
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  clearSwitchCache();
  await close?.();
  close = undefined;
});

/** A group chat in HQ, and the service in place of `fetch`. */
async function world() {
  const t = await createTestDb();
  close = t.close;
  const db: Database = t.db;
  app.db = db;
  const service = createStandIn({ start: null });
  /** How the service takes a chat's state now. */
  const taking = { as: "working" as "working" | "failing" | "closed" };
  /** Each chat state HQ sent. */
  const sent: { chatId: string; body: CallBody<"chat"> }[] = [];
  /** The address of everything HQ asked of the service. */
  const asked: string[] = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    asked.push(String(url));
    const { pathname } = new URL(url);
    const [, , what, chatId, ...more] = pathname.split("/");
    if (what === "chats" && init.method === "PUT" && more.length === 0) {
      const body = JSON.parse(String(init.body)) as CallBody<"chat">;
      sent.push({ chatId: chatId!, body });
      if (taking.as === "failing")
        return Promise.resolve(new Response(null, { status: 503 }));
      if (taking.as === "closed")
        return Promise.resolve(
          Response.json({ version: body.state.version, closed: true }),
        );
    }
    return service.fetch(url, init);
  });

  await db.insert(chapterSettings).values({
    name: "timeZone",
    value: "America/Chicago",
  });
  const setSwitch = async (state: "off" | "everyone") => {
    await db
      .insert(featureSwitches)
      .values({ name: "messages", state })
      .onConflictDoUpdate({ target: featureSwitches.name, set: { state } });
    clearSwitchCache();
  };
  await setSwitch("everyone");

  let n = 0;
  async function person(firstName: string) {
    const email = `member${++n}@example.test`;
    const accountId = randomUUID();
    await db
      .insert(accounts)
      .values({ id: accountId, name: `${firstName} Stone`, email });
    await db.insert(signInMethods).values({
      id: randomUUID(),
      accountId,
      providerId: "credential",
      userId: accountId,
      password: "never-signs-in",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const [{ id }] = await db
      .insert(members)
      .values({ firstName, lastName: "Stone", email, accountId })
      .returning({ id: members.id });
    return id;
  }

  const me = await person("Maya");
  const others = [await person("Sam"), await person("Lee")];
  const chatId = randomUUID();
  const started = await startChat(
    db,
    { memberId: me },
    { id: chatId, memberIds: others, name: CHAT_NAME },
  );
  if (!started.ok) throw new Error(JSON.stringify(started));
  sent.length = 0;
  asked.length = 0;

  const versionOf = async () =>
    (
      await db
        .select({ version: chats.version })
        .from(chats)
        .where(eq(chats.id, chatId))
    )[0]!.version;

  const entries = (summaries = "Restored a chat%") =>
    db
      .select()
      .from(auditLog)
      .where(
        and(eq(auditLog.recordId, chatId), like(auditLog.summary, summaries)),
      );

  return {
    db,
    service,
    taking,
    sent,
    asked,
    chatId,
    setSwitch,
    versionOf,
    entries,
  };
}

/** Calls the route as the restore does, or signed some other way. */
async function restored(
  chatId: string,
  run: string,
  signedWith: "restore" | "call" | null = "restore",
  restoredTo: number | null = RESTORED_TO,
) {
  const { POST } = await import("@/app/api/messages/restored/route");
  const body = JSON.stringify({ chatId, restoredTo, run });
  const signature = signedWith
    ? await signCall(
        STAND_IN_SECRETS,
        { method: "POST", path: PATH, body },
        Date.now(),
        signedWith,
      )
    : {};
  return POST(
    new Request(ORIGIN + PATH, {
      method: "POST",
      body,
      headers: { "Content-Type": "application/json", ...signature },
    }),
  );
}

/** Asks whether HQ has a chat, signed as the restore does or some other way. */
async function restorable(
  chatId: string,
  signedWith: "restore" | "call" | null = "restore",
) {
  const { GET } = await import("@/app/api/messages/restored/[id]/route");
  const path = `${PATH}/${chatId}`;
  const signature = signedWith
    ? await signCall(
        STAND_IN_SECRETS,
        { method: "GET", path, body: "" },
        Date.now(),
        signedWith,
      )
    : {};
  return GET(new Request(ORIGIN + path, { headers: { ...signature } }), {
    params: Promise.resolve({ id: chatId }),
  });
}

async function answerOf(response: Response) {
  expect(response.status).toBe(200);
  return (await response.json()) as { arrived: boolean };
}

describe("HQ, when a chat is restored", () => {
  it("Confirm HQ sends the chat's current state for the run and answers that it arrived", async () => {
    const w = await world();
    const run = randomUUID();

    expect(await answerOf(await restored(w.chatId, run))).toEqual({
      arrived: true,
    });

    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.chatId).toBe(w.chatId);
    expect(w.sent[0]!.body.restored).toBe(run);
    expect(w.sent[0]!.body.state).toEqual(await loadChatState(w.db, w.chatId));
  });

  it("Confirm each run is in the audit log once, with the time in the chapter's time zone and no names", async () => {
    const w = await world();
    const run = randomUUID();

    await answerOf(await restored(w.chatId, run));
    await answerOf(await restored(w.chatId, run));

    const first = await w.entries();
    expect(first.map((entry) => entry.summary)).toEqual([SUMMARY]);
    expect(first[0]!.recordId).toBe(w.chatId);
    const written = JSON.stringify(first);
    for (const name of [CHAT_NAME, "Maya", "Stone", "Sam ", "Lee "])
      expect(written, "no names in the entry").not.toContain(name);

    await answerOf(await restored(w.chatId, randomUUID()));
    expect(await w.entries(), "another run has its own").toHaveLength(2);
  });

  it("Confirm a chat is restored the same with messages switched off for everyone", async () => {
    const w = await world();
    await w.setSwitch("off");
    const run = randomUUID();

    expect(await answerOf(await restored(w.chatId, run))).toEqual({
      arrived: true,
    });
    expect(w.sent.map((one) => one.body.restored)).toEqual([run]);
    expect(await w.entries()).toHaveLength(1);
  });

  for (const [what, taking] of [
    ["the service can't take the state", "failing"],
    ["the chat is still closed", "closed"],
  ] as const) {
    it(`Confirm HQ answers that it didn't arrive, and logs nothing, when ${what}`, async () => {
      const w = await world();
      w.taking.as = taking;

      expect(await answerOf(await restored(w.chatId, randomUUID()))).toEqual({
        arrived: false,
      });
      expect(w.sent.length).toBeGreaterThan(0);
      expect(await w.entries()).toEqual([]);
    });
  }

  it("Confirm HQ raises its version past a higher one the service holds, and the state arrives", async () => {
    const w = await world();
    const state = (await loadChatState(w.db, w.chatId))!;
    const { method, key } = callNamed("chat");
    const path = callPath("chat", w.chatId);
    const body = JSON.stringify({
      state: { ...state, version: state.version + 40, name: "Left over" },
      lines: [],
    });
    const put = await w.service.fetch(SERVICE + path, {
      method,
      body,
      headers: await signCall(
        STAND_IN_SECRETS,
        { method, path, body },
        Date.now(),
        key as "call",
      ),
    });
    expect(put.status).toBe(200);
    const run = randomUUID();

    expect(await answerOf(await restored(w.chatId, run))).toEqual({
      arrived: true,
    });

    const version = await w.versionOf();
    expect(version).toBeGreaterThan(state.version + 40);
    expect(w.service.held.chat(w.chatId)).toMatchObject({
      version,
      name: CHAT_NAME,
    });
    expect(w.sent.at(-1)!.body.restored).toBe(run);
    expect(await w.entries()).toHaveLength(1);
  });

  it("Confirm HQ refuses the request signed with its calling key or not signed at all", async () => {
    const w = await world();

    for (const signedWith of ["call", null] as const) {
      const response = await restored(w.chatId, randomUUID(), signedWith);
      expect(response.status, `signed with ${signedWith}`).toBe(401);
    }
    expect(w.sent).toEqual([]);
    expect(await w.entries()).toEqual([]);
  });
});

describe("HQ, before and after a restore", () => {
  for (const state of ["everyone", "off"] as const) {
    it(`Confirm HQ says whether it has a chat, and changes and sends nothing, with messages switched ${state === "off" ? "off for everyone" : "on"}`, async () => {
      const w = await world();
      await w.setSwitch(state);
      const logged = await w.db.select().from(auditLog);

      for (const [chatId, known] of [
        [w.chatId, true],
        [randomUUID(), false],
      ] as const) {
        const response = await restorable(chatId);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ known });
      }

      expect(w.asked, "nothing is asked of the service").toEqual([]);
      expect(await w.db.select().from(auditLog)).toEqual(logged);
    });
  }

  it("Confirm HQ won't say whether it has a chat when signed with its calling key or not at all", async () => {
    const w = await world();

    for (const signedWith of ["call", null] as const) {
      const response = await restorable(w.chatId, signedWith);
      expect(response.status, `signed with ${signedWith}`).toBe(401);
    }
  });

  it("Confirm a chat opened again after a restore that stopped gets its state and is in the audit log once for each run, with no names", async () => {
    const w = await world();
    const run = randomUUID();
    const open = async (which: string) =>
      answerOf(await restored(w.chatId, which, "restore", null));

    expect(await open(run)).toEqual({ arrived: true });
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.body.restored).toBe(run);
    expect(w.sent[0]!.body.state).toEqual(await loadChatState(w.db, w.chatId));
    await open(run);

    const first = await w.entries(OPENED);
    expect(first.map((entry) => entry.summary)).toEqual([OPENED]);
    const written = JSON.stringify(first);
    for (const name of [CHAT_NAME, "Maya", "Stone", "Sam ", "Lee "])
      expect(written, "no names in the entry").not.toContain(name);
    expect(await w.entries(), "nothing says it was restored").toEqual([]);

    await open(randomUUID());
    expect(await w.entries(OPENED), "another run has its own").toHaveLength(2);
  });
});

// ---- The workflow ----

const workflow = () =>
  readFileSync(".github/workflows/messages-restore.yml", "utf8").replace(
    /\r\n/g,
    "\n",
  );

/** The lines indented under each line that fits, the line's own value first. */
function blocks(text: string, start: RegExp): string[] {
  const lines = text.split("\n");
  return lines.flatMap((line, i) => {
    const found = start.exec(line);
    if (!found) return [];
    const depth = line.length - line.trimStart().replace(/^- /, "").length;
    const under: string[] = [line.slice(found[0].length)];
    for (const next of lines.slice(i + 1)) {
      if (next.trim() !== "" && next.length - next.trimStart().length <= depth)
        break;
      under.push(next);
    }
    return [under.join("\n")];
  });
}

describe("The restore workflow", () => {
  it("Confirm the restore only starts by hand", () => {
    const [on] = blocks(workflow(), /^on:/);
    expect(on, "an `on:` block").toBeDefined();
    const triggers = [...on!.matchAll(/^ {2}([A-Za-z_]+):/gm)].map((m) => m[1]);
    expect(triggers).toEqual(["workflow_dispatch"]);
  });

  it("Confirm the restore runs only from main, in the environment that asks for approval", () => {
    const text = workflow();
    expect(text).toMatch(/refs\/heads\/main|github\.ref_name\s*==\s*'main'/);
    const [jobs] = blocks(text, /^jobs:/);
    const each = blocks(jobs!, /^ {2}[A-Za-z0-9_-]+:/);
    const trusted = each.filter((job) => job.includes("secrets."));
    expect(trusted.length, "a job that uses secrets").toBeGreaterThan(0);
    for (const job of trusted)
      expect(job).toMatch(/environment:\s*(name:\s*)?["']?messages-restore\b/);
  });

  it("Confirm the restore uploads no files from its run", () => {
    expect(workflow()).not.toContain("upload-artifact");
  });

  it("Confirm nothing typed into the restore's form is written into a script", () => {
    const scripts = blocks(workflow(), /^\s*(- )?run:/);
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts)
      expect(script).not.toMatch(/\$\{\{[^}]*\binputs\b/);
  });

  it("Confirm whoever approves a run sees what it will do, from which copy, to which chat and time", () => {
    const [name] = blocks(workflow(), /^run-name:/);
    expect(name, "a `run-name`").toBeDefined();
    for (const input of ["do", "copy", "chat", "time"])
      expect(name).toMatch(new RegExp(`\\binputs\\.${input}\\b`));
  });

  it("Confirm the restore can look, restore or only open a chat", () => {
    const [on] = blocks(workflow(), /^on:/);
    const [input] = blocks(on!, /^ +do:/);
    expect(input, "a `do` input").toBeDefined();
    const [options] = blocks(input!, /^ +options:/);
    expect(options, "the choices of `do`").toBeDefined();
    const choices = options!.replace(/#.*$/gm, "").match(/[a-z]+/g);
    expect(choices?.sort()).toEqual(["look", "open", "restore"]);
  });
});
