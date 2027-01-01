// First, as Next's server loads it: it gives the rest of Next the storage it
// needs, and anything of Next's loaded before it goes without.
import "next/dist/server/node-environment-baseline";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { pinClock, unpinClock } from "@/server/clock.ts";
import type { Database } from "@/server/db/index.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { profileViewer } from "@/server/profile-fields.ts";
import type { Permission } from "@/server/permissions/list.ts";
import { resetStorage, setStorage } from "@/server/storage/client.ts";
import { everythingAsked, type Asked } from "../../scripts/who-may.ts";
import { sessionCookies } from "../support/auth.ts";
import { createTestDb } from "../support/db.ts";
import type { Area, Ask, Line, Person, Try } from "../who-may/line.ts";
import { smallest } from "../who-may/smallest.ts";
import { makeWorld, TODAY, type World } from "../who-may/world.ts";

// Every line of the table of who may do what, tried as someone allowed and
// someone refused. Only yes or no: what each does is its own feature's to test.

/** Thrown in place of an action's work: whoever got here was let in. */
class Reached extends Error {}

const asking = vi.hoisted(() => ({
  db: null as unknown,
  memberId: null as string | null,
  systemAdmin: false,
  /** Their session's cookie, for what Better Auth answers. */
  cookie: "",
  /** Stop where an action's work starts, for one its code decides alone. */
  stopAtWork: false,
  reached: false,
  specs: new Map<unknown, { input: unknown }>(),
}));
const actor = () => (asking.memberId ? { memberId: asking.memberId } : null);

vi.mock("@/server/actions/define.ts", async (original) => {
  const real = await original<typeof import("@/server/actions/define.ts")>();
  type Spec = { input: unknown; run: (ctx: unknown) => Promise<unknown> };
  const watched =
    (define: (spec: never) => unknown) =>
    (spec: Spec): unknown => {
      const made = define({
        ...spec,
        run: async (ctx: unknown) => {
          asking.reached = true;
          if (asking.stopAtWork) throw new Reached();
          return spec.run(ctx);
        },
      } as never);
      asking.specs.set(made, spec);
      return made;
    };
  return {
    ...real,
    defineAction: watched(real.defineAction as never),
    defineRead: watched(real.defineRead as never),
    defineSystemAction: watched(real.defineSystemAction as never),
  };
});
vi.mock("next/cache", async (original) => ({
  ...(await original<object>()),
  refresh: () => {},
  cacheTag: () => {},
  cacheLife: () => {},
  updateTag: () => {},
  revalidatePath: () => {},
}));
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers(asking.cookie ? { cookie: asking.cookie } : {}),
  cookies: async () => ({
    get: () => undefined,
    set: () => {},
    delete: () => {},
  }),
}));
vi.mock("@/server/db/index.ts", async (original) => ({
  ...(await original<object>()),
  getDb: () => asking.db,
}));
vi.mock("next/server", async (original) => ({
  ...(await original<object>()),
  connection: async () => {},
}));
// The app keeps one for its one database. Here it's made for each try's.
vi.mock("@/server/auth.ts", async (original) => {
  const real = await original<typeof import("@/server/auth.ts")>();
  const { betterAuth } = await import("better-auth");
  return {
    ...real,
    getAuth: () => betterAuth(real.authOptions(asking.db as Database)),
  };
});
vi.mock("@/server/system-auth.ts", async (original) => {
  const real = await original<typeof import("@/server/system-auth.ts")>();
  return {
    ...real,
    getSystemAuth: () => real.createSystemAuth(asking.db as Database),
  };
});
vi.mock("@/server/jobs/qstash.ts", async (original) => {
  const { createFakeQstash } = await import("../acceptance/fake-qstash.ts");
  const qstash = createFakeQstash();
  return { ...(await original<object>()), getQStash: () => qstash };
});
vi.mock("@/server/actions/actor.ts", () => ({ getActor: async () => actor() }));
vi.mock("@/server/request.ts", () => ({
  getRequestActor: async () => actor(),
  getRequestAccess: async () =>
    asking.memberId ? loadAccess(asking.db as Database, asking.memberId) : null,
  getRequestViewer: async () =>
    asking.memberId
      ? profileViewer(
          asking.db as Database,
          await loadAccess(asking.db as Database, asking.memberId),
        )
      : null,
}));
vi.mock("@/server/system-admin.ts", async (original) => ({
  ...(await original<object>()),
  systemAdminVisit: async () =>
    asking.systemAdmin
      ? {
          status: "ready",
          id: "who-may-system-admin",
          email: "who-may-system-admin@example.test",
          sessionId: "who-may-system-admin-session",
          name: "Who May",
        }
      : { status: "signed-out" },
}));

const root = resolve(import.meta.dirname, "../..");
const everything = everythingAsked(root);
const areas = import.meta.glob<{ default: Area }>("../who-may/areas/*.ts", {
  eager: true,
});
const lines = new Map(
  Object.values(areas).flatMap((a) => Object.entries(a.default)),
);

let t: Awaited<ReturnType<typeof createTestDb>>;
let w: World;
beforeAll(async () => {
  pinClock(TODAY);
  vi.stubEnv("BETTER_AUTH_SECRET", "who-may-test-secret-0123456789abcdef");
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("MESSAGES_URL", "https://messages.example.test");
  vi.stubEnv("MESSAGES_SECRET", "who-may-test-secret-0123456789abcdef");
  vi.stubEnv("DESIGN_PASSWORD", "made-up");
  // Nothing here asks an outside service anything.
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("fetch failed");
  });
  t = await createTestDb();
  w = await makeWorld(t.db);
  setStorage(w.r2.storage);
}, 120_000);
afterAll(async () => {
  unpinClock();
  resetStorage();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await t.close();
});

type Module = Record<string, unknown>;
const load = (a: Asked) =>
  import(/* @vite-ignore */ join(root, a.file)) as Promise<Module>;

const memberId = (person: Person): string | null => {
  if (person === "signed-out" || person === "system-admin") return null;
  const [kind, permission] = person.split(":") as [string, Permission];
  if (kind === "only") return w.only[permission];
  if (kind === "all-but") return w.allBut[permission];
  return w.people[person as keyof World["people"]];
};

class Undo extends Error {}

/** Runs something as someone, and undoes whatever it did. */
async function as<T>(
  who: string | null,
  run: (world: World) => Promise<T>,
  options: { stopAtWork?: boolean; systemAdmin?: boolean } = {},
): Promise<T> {
  let answer: T;
  try {
    await t.db.transaction(async (tx) => {
      asking.db = tx;
      asking.memberId = who;
      asking.stopAtWork = options.stopAtWork ?? false;
      asking.systemAdmin = options.systemAdmin ?? false;
      asking.reached = false;
      asking.cookie = "";
      answer = await run({ ...w, db: tx as unknown as Database });
      throw new Undo();
    });
  } catch (error) {
    if (!(error instanceof Undo)) throw error;
  }
  return answer!;
}

type Outcome = "yes" | "refused" | string;

async function outcomeOf(
  line: Line | undefined,
  answer: unknown,
): Promise<Outcome> {
  if (line?.saysYes) {
    if (await line.saysYes(answer)) return "yes";
    // A server error is no refusal.
    return answer instanceof Response && answer.status >= 500
      ? `status ${answer.status}`
      : "refused";
  }
  if (answer instanceof Response) {
    if ([401, 403, 404].includes(answer.status)) return "refused";
    // A route can pass on an action's answer as it is.
    const said: unknown = await answer
      .clone()
      .json()
      .catch(() => null);
    if (said && typeof said === "object" && "ok" in said)
      return outcomeOf(line, said);
    return answer.status < 400 ? "yes" : `status ${answer.status}`;
  }
  if (answer && typeof answer === "object" && "ok" in answer) {
    if (answer.ok) return "yes";
    const { error } = answer as { error?: string };
    if (["not-signed-in", "forbidden", "not-found"].includes(error ?? ""))
      return "refused";
    // Only once let in: input that never got that far says nothing.
    if (line?.stopsLater && asking.reached && error === "invalid-input")
      return "yes";
  }
  return `answered ${JSON.stringify(answer)}`;
}

/** Where Next sends a browser when a route or an action throws a redirect. */
async function redirected(run: () => unknown): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    const { digest } = error as { digest?: unknown };
    if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT"))
      throw error;
    const location = digest.split(";")[2]!;
    return new Response(null, { status: 307, headers: { location } });
  }
}

/** Calls it the way the app does. */
async function call(
  a: Asked,
  world: World,
  line: Line | undefined,
  input: unknown,
): Promise<unknown> {
  if (line?.call) return line.call(world, actor(), input);
  const made = (await load(a))[a.name];
  if (typeof made !== "function")
    throw new Error(`${a.key} isn't exported: give its line a \`call\`.`);
  if (a.kind === "server-action") return redirected(() => made(input));
  if (a.kind === "system") return made(world.db, input);
  if (a.kind !== "route") return made(world.db, actor(), input);
  const { params = {}, query, body, headers } = (input ?? {}) as Ask;
  const [method, path] = a.key.split(" ") as [string, string];
  const url = new URL(
    path.replace(
      /\[+(?:\.\.\.)?(\w+)\]+/g,
      (_, name: string) => params[name] ?? "made-up",
    ),
    "http://localhost:3000",
  );
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
  const { NextRequest } = await import("next/server");
  const request = new NextRequest(url, {
    method,
    headers: {
      origin: url.origin,
      host: url.host,
      "content-type": "application/json",
      ...headers,
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return redirected(() => made(request, { params: Promise.resolve(params) }));
}

/** The input its line gives, or the smallest one its own rules take. */
async function inputFor(a: Asked, world: World, line: Line | undefined) {
  if (line?.input) return line.input(world);
  if (a.kind === "route" || a.kind === "server-action") return undefined;
  const spec = asking.specs.get((await load(a))[a.name]);
  if (!spec) return undefined;
  const schema = spec.input as z.ZodType;
  const input = line?.add
    ? { ...(smallest(schema) as object), ...line.add }
    : smallest(schema);
  const parsed = schema.safeParse(input);
  if (!parsed.success)
    throw new Error(
      `Give ${a.key} an input in its line: the smallest one made for it is refused for ${JSON.stringify(parsed.error.issues.map((i) => [i.path.join("."), i.message]))}.`,
    );
  return input;
}

async function cookieFor(world: World, who: string): Promise<string> {
  const { accounts, members } = world.tables;
  const [account] = await world.db
    .select({ email: accounts.email })
    .from(members)
    .innerJoin(accounts, world.is(accounts.id, members.accountId))
    .where(world.is(members.id, who));
  return (await sessionCookies(world.db, account!.email))
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
}

async function tried(a: Asked, line: Line, attempt: Try): Promise<Outcome> {
  const { as: person, ...own } =
    typeof attempt === "string" ? { as: attempt } : attempt;
  return as(
    memberId(person),
    async (world) => {
      if (line.realSession && asking.memberId)
        asking.cookie = await cookieFor(world, asking.memberId);
      await line.given?.(world);
      await own.given?.(world);
      const input = own.input
        ? await own.input(world)
        : await inputFor(a, world, line);
      return outcomeOf(line, await call(a, world, line, input));
    },
    { systemAdmin: person === "system-admin" },
  );
}

/** Whether someone gets as far as the work, with nothing it does done. */
async function letIn(
  a: Asked,
  line: Line | undefined,
  who: string | null,
  change: (input: unknown) => unknown = (i) => i,
): Promise<Outcome> {
  return as(
    who,
    async (world) => {
      try {
        const input = change(await inputFor(a, world, line));
        const answer = await call(a, world, line, input);
        return asking.reached ? "yes" : outcomeOf(line, answer);
      } catch (error) {
        if (error instanceof Reached || asking.reached) return "yes";
        throw error;
      }
    },
    { stopAtWork: true },
  );
}

/** Fails with each person it got wrong, in words. */
function allAsExpected(answers: [string, Outcome, "yes" | "refused"][]) {
  const wrong = answers.filter(([, said, should]) => said !== should);
  if (wrong.length > 0)
    throw new Error(
      wrong
        .map(
          ([who, said, should]) =>
            `${who}: ${said}, and it should be ${should}`,
        )
        .join("\n"),
    );
}

const name = (attempt: Try) =>
  typeof attempt === "string"
    ? attempt
    : `${attempt.as}, with its own input or set-up`;

describe("What a permission alone decides", () => {
  const plain = everything.filter(
    (a) => a.permission && a.permission !== "any-member",
  );
  it.each(plain.map((a) => [a.key, a] as const))("%s", async (_key, a) => {
    const line = lines.get(a.key);
    const permission = a.permission as Permission;
    allAsExpected([
      ["its only holder", await letIn(a, line, w.only[permission]), "yes"],
      ["an admin", await letIn(a, line, w.people.admin), "yes"],
      [
        "someone with every other one",
        await letIn(a, line, w.allBut[permission]),
        "refused",
      ],
      ["a member", await letIn(a, line, w.people.plain), "refused"],
      ["signed out", await letIn(a, line, null), "refused"],
    ]);
    if (!a.orOwnRecord) return;
    const themself = await letIn(a, line, w.people.plain, (input) => ({
      ...(input as object),
      memberId: w.people.plain,
    }));
    allAsExpected([["themself", themself, "yes"]]);
  });
});

describe("What its own work or its line decides", () => {
  const rest = everything.filter((a) => lines.get(a.key)?.who);
  it.each(rest.map((a) => [a.key, a] as const))("%s", async (_key, a) => {
    const line = lines.get(a.key)!;
    const { allowed = [], refused = [] } = line;
    const answers: Parameters<typeof allAsExpected>[0] = [];
    if (line.who === "everyone" && allowed.length === 0) {
      answers.push(["a member", await letIn(a, line, w.people.plain), "yes"]);
    } else {
      expect(allowed.length, "someone it works for").toBeGreaterThan(0);
    }
    if (!["everyone", "no sign-in"].includes(line.who!))
      expect(refused.length, "someone it's refused for").toBeGreaterThan(0);
    if (!allowed.some((t) => t === "signed-out"))
      answers.push(["signed out", await letIn(a, line, null), "refused"]);
    for (const attempt of allowed)
      answers.push([name(attempt), await tried(a, line, attempt), "yes"]);
    for (const attempt of refused)
      answers.push([name(attempt), await tried(a, line, attempt), "refused"]);
    allAsExpected(answers);
  });
});

it("runs each of the system admin's actions only from something with a line", () => {
  // Run by the deploy itself, with nobody asking.
  const BY_HQ = ["setup.addChairRoleAsSystemAdmin"];
  const run = new Set(everything.flatMap((a) => a.runs));
  expect(
    everything
      .filter((a) => a.kind === "system" && !run.has(a.key))
      .map((a) => a.key),
  ).toEqual(BY_HQ);
});
