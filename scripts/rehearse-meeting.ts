// Rehearses a chapter meeting: many members on one Wi-Fi sign in and check in to
// one event at the same time, against a production build on this computer.
//
// Usage: pnpm rehearse [--full] [--people 70] [--built] [--out report.md]
//   --full    signs in over 5 minutes and checks in over 2, as a meeting does.
//             Otherwise both are squeezed into about a minute, which is harder.
//   --built   uses the build that's already here.
//   --out     also saves the report, and every request's time beside it.
//
// It starts a throwaway Postgres in Docker, fills it with made-up members, builds
// and starts the app, and removes the database at the end, even on Ctrl+C. It
// can't reach the live site or a shared database: the app gets only the settings
// written here, and it stops when a file of real ones is in this folder.
//
// One phone is a real browser. What it asks HQ for is written down, and every
// other phone then asks for the same things in the same rhythm, as itself. The
// organiser's screen is a real browser too, and phones scan the code it shows.

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  createWriteStream,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { createRequire, registerHooks } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  chromium,
  devices,
  type Browser,
  type BrowserContext,
} from "@playwright/test";
import {
  busiestMinute,
  report,
  wentWell,
  type Call,
  type Rehearsal,
} from "./rehearsal-report.ts";
import {
  docker,
  exitUnlessDockerRuns,
  newPostgresName,
  postgresURL,
  startPostgres,
} from "./throwaway-postgres.ts";

const { values: options } = parseArgs({
  options: {
    full: { type: "boolean", default: false },
    built: { type: "boolean", default: false },
    people: { type: "string", default: "70" },
    out: { type: "string" },
  },
});
const PEOPLE = Number(options.people);
if (!Number.isInteger(PEOPLE) || PEOPLE < 2 || PEOPLE > 500) {
  console.error("--people takes a whole number from 2 to 500.");
  process.exit(1);
}
const SIGN_IN_MS = options.full ? 5 * 60_000 : 25_000;
const CHECK_IN_MS = options.full ? 2 * 60_000 : 25_000;

/** The meeting's Wi-Fi: an address kept for examples. */
const WIFI = "203.0.113.7";
const PASSWORD = "a-made-up-password";
// The organiser's phone, and a member a few steps away.
const HERE = { latitude: 32.7757, longitude: -117.0719 };
const NEAR = { latitude: 32.7759, longitude: -117.0719 };
/** HQ's pages give up on an answer after this. */
const PATIENCE_MS = 15_000;
/** A code is shown for 20 seconds and works for 10 more. */
const CODE_LASTS_MS = 30_000;

const realSettings = [
  ".env",
  ".env.local",
  ".env.production",
  ".env.production.local",
].filter((file) => existsSync(file));
if (realSettings.length) {
  console.error(
    `${realSettings.join(" and ")} is in this folder, and the app would read it, so the rehearsal could reach a real service. Nothing has run. Run it from a worktree without that file (git worktree add).`,
  );
  process.exit(1);
}
exitUnlessDockerRuns();

/** What every program needs to run here, and none of this terminal's secrets. */
const PLAIN = Object.fromEntries(
  Object.entries(process.env).filter(([name]) =>
    /^(path|pathext|systemroot|systemdrive|comspec|windir|temp|tmp|tmpdir|home|homedrive|homepath|userprofile|appdata|localappdata|programfiles|programdata|lang|shell|npm_execpath|pnpm_home)$/i.test(
      name,
    ),
  ),
);

const require = createRequire(import.meta.url);
// rrule's names can only be imported one by one through a bundler, as the app
// does. Loaded directly, they're all on its default export.
const rrule = pathToFileURL(require.resolve("rrule")).href;
registerHooks({
  resolve: (name, context, next) =>
    name === "rrule"
      ? { url: `${rrule}?names`, shortCircuit: true }
      : next(name, context),
  load: (url, context, next) =>
    url === `${rrule}?names`
      ? {
          format: "module",
          shortCircuit: true,
          source: `import all from "${rrule}"; export const { RRule } = all;`,
        }
      : next(url, context),
});

let stopped = false;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => (stopped = true));
const stopIfAsked = () => {
  if (stopped) throw new Error("Stopped.");
};

/** Numbers that look random and are the same on every run. */
function numbers(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

function pnpm(args: string[], env: NodeJS.ProcessEnv) {
  const pm = process.env.npm_execpath ?? "pnpm";
  const [command, before] = /\.[cm]?js$/.test(pm)
    ? [process.execPath, [pm]]
    : [pm, []];
  const run = spawnSync(command, [...before, ...args], {
    stdio: "inherit",
    env,
  });
  if (run.status !== 0) throw new Error(`pnpm ${args.join(" ")} failed.`);
}

/** Stands in for QStash: counts what HQ hands it, and delivers nothing. */
async function countingQStash() {
  const seen = { messages: 0 };
  const server = createServer((request, response) => {
    if (request.url?.startsWith("/v2/publish")) seen.messages++;
    request.resume();
    response.setHeader("content-type", "application/json");
    response.end(
      request.method === "GET" ? "[]" : JSON.stringify({ messageId: "none" }),
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return { seen, url: `http://127.0.0.1:${port}`, close: () => server.close() };
}

async function freePort() {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

type Person = { id: string; email: string };

/** The meeting's members, all signed up, and its event with check-in open. */
async function setTheScene() {
  // Only now: they find the database through the settings made below.
  const [
    { getDb },
    s,
    { seedAccountTypes, seedTerms, seedMembers, SEED_PASSWORD },
    { createEvent },
    { createRequirement },
    { formatChapterTime },
    { getChapterSettings },
    { createAccount },
    { eq },
  ] = await Promise.all([
    import("../server/db/index.ts"),
    import("../server/db/schema.ts"),
    import("../server/db/seed.ts"),
    import("../server/actions/events.ts"),
    import("../server/actions/requirements.ts"),
    import("../server/chapter-time.ts"),
    import("../server/chapter-settings.ts"),
    import("../server/accounts.ts"),
    import("drizzle-orm"),
  ]);
  const db = getDb();

  // As members find HQ at launch: what waits is off, and the rest is on.
  const { off } = JSON.parse(
    readFileSync("tests/launch-switches.json", "utf8"),
  ) as { off: Record<string, unknown> };
  for (const name of Object.keys(off))
    await db
      .insert(s.featureSwitches)
      .values({ name, state: "off" })
      .onConflictDoUpdate({
        target: s.featureSwitches.name,
        set: { state: "off" },
      });

  const people = Array.from({ length: PEOPLE }, (_, i) => ({
    id: randomUUID(),
    accountId: randomUUID() as string,
    email: `rehearsal-${i + 1}@example.test`,
    firstName: "Rehearsal",
    lastName: `Member ${String(i + 1).padStart(3, "0")}`,
  }));
  const nameOf = (p: (typeof people)[number]) => `${p.firstName} ${p.lastName}`;
  // One password for all, so it's worked out only once here. HQ still checks it
  // for each of them, which is the slow part of signing in.
  const [first, ...rest] = people as [
    (typeof people)[number],
    ...typeof people,
  ];
  first.accountId = (
    await createAccount(db, {
      email: first.email,
      password: PASSWORD,
      name: nameOf(first),
    })
  ).id;
  const [method] = await db
    .select()
    .from(s.signInMethods)
    .where(eq(s.signInMethods.userId, first.accountId));
  await db.insert(s.accounts).values(
    rest.map((p) => ({
      id: p.accountId,
      email: p.email,
      name: nameOf(p),
      emailVerified: true,
    })),
  );
  await db.insert(s.signInMethods).values(
    rest.map((p) => ({
      ...method!,
      id: randomUUID(),
      accountId: p.accountId,
      userId: p.accountId,
    })),
  );
  await db.insert(s.members).values(people);
  await db.insert(s.memberAccountTypes).values(
    people.map((p) => ({
      memberId: p.id,
      termId: seedTerms.fall2026.id,
      accountTypeId: seedAccountTypes.active.id,
    })),
  );

  // Everyone has a phone HQ can push to, so whatever HQ pushes is counted.
  // Nothing is delivered: the stand-in for QStash only counts.
  await db.insert(s.pushSubscriptions).values(
    people.map((p) => ({
      memberId: p.id,
      endpoint: `https://push.example.test/${p.id}`,
      p256dh: "made-up",
      auth: "made-up",
    })),
  );

  // The President organises it.
  const email = seedMembers[0]!.email;
  const [president] = await db
    .select({ id: s.members.id })
    .from(s.members)
    .where(eq(s.members.email, email));
  const actor = { memberId: president!.id };
  const requirement = await createRequirement(db, actor, {
    name: "Rehearsed meetings",
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const { timeZone } = await getChapterSettings(db);
  const wall = (minutes: number) =>
    formatChapterTime(
      new Date(Date.now() + minutes * 60_000),
      timeZone,
      "yyyy-MM-dd'T'HH:mm",
    );
  const event = await createEvent(db, actor, {
    title: "Rehearsed chapter meeting",
    // Check-in opens half an hour before.
    starts: wall(15),
    ends: wall(135),
    locations: [{ text: "Student Union" }],
    attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
  });
  if (!event.ok) throw new Error(JSON.stringify(event));
  const eventId = event.data.id as string;
  await db
    .insert(s.eventSignUps)
    .values(people.map((p) => ({ eventId, memberId: p.id })));
  return {
    db,
    s,
    eventId,
    people: people.map(({ id, email }): Person => ({ id, email })),
    organiser: { ...actor, email, password: SEED_PASSWORD },
  };
}
type Scene = Awaited<ReturnType<typeof setTheScene>>;

// ---- the phones -------------------------------------------------------------

/** One request the real phone made, for the others to make too. */
type Step = {
  /** How long after the page was opened. */
  after: number;
  method: string;
  url: string;
  headers: Record<string, string>;
  opensPage: boolean;
};
type Journey = {
  open: Step[];
  home: Step[];
  /** The event's page, which people open in the minutes before. */
  event: Step[];
  scan: Step[];
  /** Files Vercel's network answers for by itself. */
  files: { count: number; bytes: number };
};

const isFile = (url: URL) =>
  /^\/_next\/static\/|\.(js|css|woff2?|png|svg|ico|webmanifest|jpg|webp)$/.test(
    url.pathname,
  );

/** What a request was for, in words that are the same for every phone. */
function nameOf(step: Pick<Step, "method" | "url" | "opensPage">) {
  const { pathname } = new URL(step.url, "http://hq.test");
  const place = pathname
    .replace(/^\/check-in\/.+/, "/check-in/{code}")
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "{id}");
  if (step.method !== "GET") return place;
  return step.opensPage ? `Open ${place}` : `Part of a page: ${place}`;
}

async function signInOnScreen(
  context: BrowserContext,
  base: string,
  who: { email: string; password: string },
) {
  const page = await context.newPage();
  await page.goto(base);
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password").fill(who.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByLabel("Password").waitFor({ state: "detached" });
  return page;
}

/** Signs in and checks in on a real phone's browser, writing down each request. */
async function realPhone(
  context: BrowserContext,
  base: string,
  person: Person,
  eventId: string,
  code: () => string,
): Promise<Journey> {
  const files = { count: 0, bytes: 0 };
  let steps: Step[] = [];
  let openedAt = Date.now();
  let lastAt = Date.now();
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== base) return;
    lastAt = Date.now();
    if (isFile(url)) return;
    const kept = Object.entries(request.headers()).filter(([name]) =>
      /^(accept|rsc|next-|purpose|sec-purpose)/.test(name),
    );
    // A page is opened: what follows is timed from here.
    if (request.isNavigationRequest()) openedAt = Date.now();
    steps.push({
      after: Date.now() - openedAt,
      method: request.method(),
      url: url.pathname + url.search,
      headers: Object.fromEntries(kept),
      opensPage: request.isNavigationRequest(),
    });
  });
  context.on("requestfinished", async (request) => {
    const url = new URL(request.url());
    if (url.origin !== base || !isFile(url)) return;
    files.count++;
    const sizes = await request.sizes().catch(() => null);
    files.bytes += sizes?.responseBodySize ?? 0;
  });
  /** What the pages asked for, once they've asked for nothing more. */
  const settled = async () => {
    while (Date.now() - lastAt < 1_500) await sleep(200);
    const done = steps.filter((step) => step.method === "GET");
    steps = [];
    return done;
  };

  const page = await signInOnScreen(context, base, {
    email: person.email,
    password: PASSWORD,
  });
  const both = await settled();
  // The sign-in page and home are both at `/`, one after the other.
  const second = both.findLastIndex((step) => step.opensPage);
  if (second < 1)
    throw new Error(
      "The real phone's sign-in didn't open the app's home page.",
    );
  await page.goto(`${base}/events/${eventId}`);
  const event = await settled();
  await page.goto(base + code());
  await page.getByRole("button", { name: "Share my location" }).click();
  await page.getByRole("heading", { name: "You're checked in" }).waitFor();
  return {
    open: both.slice(0, second),
    home: both.slice(second),
    event,
    scan: await settled(),
    files,
  };
}

type Kept = Call & {
  signsIn: boolean;
  /** Already in the count of the organiser's requests. */
  organiser?: true;
};

/** Everyone else's phone: a cookie jar and the real phone's requests. */
class Phone {
  private cookies = new Map<string, string>();
  private base: string;
  private calls: Kept[];
  private lag: () => number;

  /** On a weak connection, each request sets off up to `lag` later. */
  constructor(base: string, calls: Kept[], lag: () => number) {
    this.base = base;
    this.calls = calls;
    this.lag = lag;
  }

  async ask(
    step: Omit<Step, "after">,
    extra: { body?: unknown; meant?: boolean; giveUpAfter?: number } = {},
  ): Promise<{ status: number; text: string }> {
    let next = step;
    for (let hop = 0; hop < 6; hop++) {
      await sleep(this.lag());
      const at = Date.now();
      const about = {
        at,
        name: nameOf(next),
        kind: next.method === "GET" ? ("page" as const) : ("save" as const),
        signsIn: next.url.startsWith("/api/auth/sign-in"),
        ...(extra.meant && { meant: true as const }),
      };
      try {
        const response = await fetch(this.base + next.url, {
          method: next.method,
          redirect: "manual",
          headers: {
            ...next.headers,
            "x-forwarded-for": WIFI,
            cookie: [...this.cookies].map((pair) => pair.join("=")).join("; "),
            ...(extra.body !== undefined && {
              origin: this.base,
              "content-type": "application/json",
            }),
          },
          body:
            extra.body === undefined ? undefined : JSON.stringify(extra.body),
          signal: AbortSignal.timeout(extra.giveUpAfter ?? PATIENCE_MS),
        });
        for (const line of response.headers.getSetCookie()) {
          const [, name, value] = line.match(/^([^=]+)=([^;]*)/) ?? [];
          if (!name) continue;
          if (!value || /max-age=0/i.test(line)) this.cookies.delete(name);
          else this.cookies.set(name, value);
        }
        const text = await response.text();
        this.calls.push({
          ...about,
          ms: Date.now() - at,
          status: response.status,
          bytes: Buffer.byteLength(text),
        });
        const to = response.headers.get("location");
        if (response.status < 300 || response.status >= 400 || !to)
          return { status: response.status, text };
        const url = new URL(to, this.base + next.url);
        next = { ...next, method: "GET", url: url.pathname + url.search };
      } catch {
        this.calls.push({
          ...about,
          ms: Date.now() - at,
          status: 0,
          bytes: 0,
        });
        return { status: 0, text: "" };
      }
    }
    return { status: 0, text: "" };
  }

  /** Opens a page and asks for its parts when the real phone did. */
  async open(steps: Step[]): Promise<{ status: number; text: string }> {
    const at = Date.now();
    const all = await Promise.all(
      steps.map(async (step) => {
        await sleep(Math.max(0, step.after - (Date.now() - at)));
        return { step, answer: await this.ask(step) };
      }),
    );
    return (
      all.find(({ step }) => step.opensPage)?.answer ?? { status: 0, text: "" }
    );
  }
}

const post = (url: string) => ({
  method: "POST",
  url,
  headers: { accept: "*/*" },
  opensPage: false,
});

/** The organiser's check-in screen, and the codes it has shown. */
async function organiserScreen(
  browser: Browser,
  base: string,
  scene: Scene,
  calls: Kept[],
) {
  const context = await browser.newContext({
    geolocation: HERE,
    permissions: ["geolocation"],
    extraHTTPHeaders: { "x-forwarded-for": WIFI },
  });
  const requests = { count: 0 };
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === base && !isFile(url)) requests.count++;
  });
  // What the organiser saves is timed like everyone else's.
  context.on("requestfinished", async (request) => {
    const url = new URL(request.url());
    if (url.origin !== base || request.method() !== "POST") return;
    const response = await request.response().catch(() => null);
    const { responseEnd } = request.timing();
    calls.push({
      at: Date.now() - responseEnd,
      ms: responseEnd,
      name: `${nameOf({ method: "POST", url: url.pathname, opensPage: false })} (organiser)`,
      kind: "save",
      status: response?.status() ?? 0,
      bytes: 0,
      signsIn: url.pathname.startsWith("/api/auth/sign-in"),
      organiser: true,
    });
  });
  const page = await signInOnScreen(context, base, scene.organiser);
  await page.goto(`${base}/events/${scene.eventId}/check-in`);
  const link = page.getByRole("link", { name: "Check-in link" });
  await link.waitFor();
  const shown: { path: string; at: number }[] = [];
  const look = async () => {
    const href = await link.getAttribute("href").catch(() => null);
    if (!href) return;
    const { pathname } = new URL(href, base);
    if (shown.at(-1)?.path !== pathname)
      shown.push({ path: pathname, at: Date.now() });
  };
  await look();
  const looking = setInterval(() => void look(), 500);
  return {
    context,
    shown,
    requests,
    now: () => shown.at(-1)!.path,
    close: () => clearInterval(looking),
  };
}

/** How hard the database and HQ's own limits were pushed, seen every second. */
function watch(db: Scene["db"], sql: (typeof import("drizzle-orm"))["sql"]) {
  const most = {
    connections: 0,
    /** Queries running at one moment, and of those, waiting for another. */
    running: 0,
    waiting: 0,
    /** The longest any had been running when looked at. */
    longestMs: 0,
    flood: 0,
    passwords: 0,
  };
  const look = async () => {
    try {
      const { rows } = await db.execute<typeof most>(sql`with hq as (
          select * from pg_stat_activity
          where datname = current_database() and application_name = 'hq')
        select
        (select count(*)::int from hq) as connections,
        (select count(*)::int from hq where state = 'active') as running,
        (select count(*)::int from hq where state = 'active' and wait_event_type = 'Lock') as waiting,
        (select coalesce(max(extract(epoch from clock_timestamp() - query_start) * 1000), 0)::int
          from hq where state = 'active') as "longestMs",
        coalesce((select max(count) from rate_limit where key like 'flood|%'), 0)::int as flood,
        coalesce((select max(count) from rate_limit where key like 'password-network|%'), 0)::int as passwords`);
      for (const key of Object.keys(most) as (keyof typeof most)[])
        most[key] = Math.max(most[key], rows[0]![key]);
    } catch {
      // The next look is a second away.
    }
  };
  const looking = setInterval(() => void look(), 1_000);
  return { most, stop: () => clearInterval(looking) };
}

/**
 * What the app's server used in all: processor time in seconds, and the most
 * memory in megabytes. Null where this computer can't say.
 */
function serverUse(pid: number): { seconds: number; megabytes: number } | null {
  const [command, args] =
    process.platform === "win32"
      ? [
          "powershell",
          [
            "-NoProfile",
            "-Command",
            `$p = Get-Process -Id ${pid}; "$($p.TotalProcessorTime.TotalSeconds) $($p.PeakWorkingSet64 / 1MB)"`,
          ],
        ]
      : ["ps", ["-o", "cputimes=,rss=", "-p", `${pid}`]];
  const { stdout } = spawnSync(command, args, { encoding: "utf8" });
  const [seconds, memory] = (stdout ?? "").trim().split(/\s+/).map(Number);
  if (!Number.isFinite(seconds) || !Number.isFinite(memory)) return null;
  return {
    seconds: seconds!,
    megabytes: process.platform === "win32" ? memory! : memory! / 1024,
  };
}

/** Closes the event on the organiser's screen, as an officer does. */
async function closeOnScreen(
  context: BrowserContext,
  base: string,
  scene: Scene,
) {
  const { db, s, eventId } = scene;
  const { eq } = await import("drizzle-orm");
  // It has to be over first.
  await db
    .update(s.events)
    .set({
      startsAt: new Date(Date.now() - 2 * 60 * 60_000),
      endsAt: new Date(Date.now() - 60_000),
    })
    .where(eq(s.events.id, eventId));
  const page = await context.newPage();
  await page.goto(`${base}/events/${eventId}/close`);
  const everyone = page.getByRole("button", {
    name: "Approve everyone who checked in",
  });
  await everyone.first().click();
  await everyone.first().waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Close event" }).first().click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Close event" })
    .click();
  for (let tries = 0; tries < 60; tries++) {
    const [event] = await db
      .select({ closedAt: s.events.closedAt })
      .from(s.events)
      .where(eq(s.events.id, eventId));
    if (event?.closedAt) {
      // What it hands over goes out just after its answer.
      await sleep(2_000);
      return;
    }
    await sleep(500);
  }
  throw new Error("The organiser couldn't close the event on the screen.");
}

/** How many have exactly the credit the event gives. */
async function rightCredits({ db, s, eventId, people }: Scene) {
  const { eq } = await import("drizzle-orm");
  const [worth] = await db
    .select()
    .from(s.eventCredits)
    .where(eq(s.eventCredits.eventId, eventId));
  const given = Map.groupBy(
    await db.select().from(s.credits).where(eq(s.credits.eventId, eventId)),
    (row) => row.memberId,
  );
  return people.filter(({ id }) => {
    const own = given.get(id) ?? [];
    return (
      own.length === 1 &&
      own[0]!.amount === worth!.amount &&
      own[0]!.requirementId === worth!.requirementId
    );
  }).length;
}

/** Runs the meeting, and says what came of it. */
async function rehearse(
  base: string,
  browser: Browser,
  scene: Scene,
  messages: () => number,
  server: number,
): Promise<Rehearsal> {
  const { db, s, people, eventId } = scene;
  const { and, count, eq, sql } = await import("drizzle-orm");
  const { ONE_NETWORK } = await import("../server/sign-in-limits.ts");
  const random = numbers(826);
  // Making the event can hand over work of its own.
  const messagesBefore = messages();
  const calls: Kept[] = [];

  console.log("Opening the organiser's screen and the first phone...");
  const screen = await organiserScreen(browser, base, scene, calls);
  const context = await browser.newContext({
    ...devices["Pixel 7"],
    geolocation: NEAR,
    permissions: ["geolocation"],
    extraHTTPHeaders: { "x-forwarded-for": WIFI },
  });
  const journey = await realPhone(
    context,
    base,
    people[0]!,
    eventId,
    screen.now,
  );
  await context.close();
  stopIfAsked();
  const watching = watch(db, sql);
  const usedBefore = serverUse(server);
  const startedAt = Date.now();

  // The first phone has been through it all; the others come together.
  const others = people.slice(1).map((person, i) => {
    const weak = i % 5 === 0;
    return {
      person,
      weak,
      mistypes: i % 3 === 0,
      late: i % 7 === 0,
      twice: i % 4 === 1,
      phone: new Phone(base, calls, () => (weak ? 200 + random() * 1_300 : 0)),
      signsInAt: ((i + random()) / PEOPLE) * SIGN_IN_MS,
      // Most come as soon as the code goes up, and the rest trickle in.
      checksInAt: random() ** 1.5 * CHECK_IN_MS,
    };
  });

  console.log(`${others.length} more phones sign in...`);
  let from = Date.now();
  const inside = await Promise.all(
    others.map(async ({ person: { email }, phone, mistypes, signsInAt }) => {
      await sleep(signsInAt);
      if (stopped) return false;
      await phone.open(journey.open);
      const signIn = post("/api/auth/sign-in/email");
      if (mistypes)
        await phone.ask(signIn, {
          body: { email, password: "mistyped" },
          meant: true,
        });
      const body = { email, password: PASSWORD };
      if ((await phone.ask(signIn, { body })).status !== 200) return false;
      const home = await phone.open(journey.home);
      // Signed out, `/` is the sign-in page.
      if (home.status !== 200 || /id="password"/.test(home.text)) return false;
      // Then they look up where the meeting is.
      await sleep(random() * (SIGN_IN_MS / 5));
      return (await phone.open(journey.event)).status === 200;
    }),
  );
  const signInSeconds = (Date.now() - from) / 1000;

  // Someone who scans late needs a code that has run out.
  const ranOut = () =>
    screen.shown.findLast((c) => Date.now() - c.at > CODE_LASTS_MS + 1_000);
  while (!ranOut()) {
    stopIfAsked();
    await sleep(500);
  }
  console.log("They check in...");
  const answers: string[] = [];
  from = Date.now();
  await Promise.all(
    others.map(async ({ phone, weak, late, twice, checksInAt }) => {
      await sleep(checksInAt);
      if (stopped) return;
      /** Opens the code's page, which gives this member a pass while it works. */
      const scan = async (path: string) => {
        const page = await phone.open(
          journey.scan.map((step) => ({
            ...step,
            url: step.url.replace(/^\/check-in\/[^/?]+/, path),
          })),
        );
        return /\\?"pass\\?":\\?"([0-9a-z]+\.[\w-]{16})/.exec(page.text)?.[1];
      };
      if (late && (await scan(ranOut()!.path)))
        answers.push("a code that had run out worked");
      const pass = await scan(screen.now());
      if (!pass) {
        answers.push("no pass from a code on screen");
        return;
      }
      const send = async (more = {}) => {
        const { text } = await phone.ask(post("/api/check-in"), {
          body: { eventId, pass, ...NEAR },
          ...more,
        });
        const answer = JSON.parse(text || "{}") as {
          data?: { outcome?: string };
        };
        return answer.data?.outcome ?? "no answer";
      };
      // Gone before HQ can answer: it may or may not have saved.
      if (weak) await send({ meant: true, giveUpAfter: 5 });
      answers.push(...(await Promise.all(twice ? [send(), send()] : [send()])));
    }),
  );
  const checkInSeconds = (Date.now() - from) / 1000;
  const used = serverUse(server);
  const busySeconds = (Date.now() - startedAt) / 1000;
  screen.close();
  watching.stop();
  stopIfAsked();

  // What the database says, whatever the phones were told.
  const listed = Map.groupBy(
    await db
      .select({ memberId: s.eventCheckIns.memberId })
      .from(s.eventCheckIns)
      .where(eq(s.eventCheckIns.eventId, eventId)),
    (row) => row.memberId,
  );
  const recorded = await db
    .select({ times: count() })
    .from(s.auditLog)
    .where(
      and(
        eq(s.auditLog.recordId, eventId),
        eq(s.auditLog.action, "check-in.scan"),
      ),
    )
    .groupBy(s.auditLog.actorMemberId);

  console.log("The organiser closes the event...");
  await closeOnScreen(screen.context, base, scene);
  const rightCredit = await rightCredits(scene);

  const queued = await db
    .select({ kind: s.outbox.kind, rows: count() })
    .from(s.outbox)
    .groupBy(s.outbox.kind);
  const [emails] = await db
    .select({ rows: count() })
    .from(s.outbox)
    .where(sql`${s.outbox.kind} like '%email%'`);
  const requests =
    calls.filter((call) => !call.organiser).length +
    journey.open.length +
    journey.home.length +
    journey.event.length +
    journey.scan.length +
    // Its own sign-in and check-in.
    2 +
    screen.requests.count;
  const stopsVercel = "The app stops until the 30 days are over";
  const strange = answers.filter((a) => !["checked-in", "already"].includes(a));
  return {
    people: PEOPLE,
    signedIn: 1 + inside.filter(Boolean).length,
    signInSeconds,
    checkedIn: people.filter(({ id }) => listed.has(id)).length,
    checkInSeconds,
    twice:
      [...listed.values()].filter((list) => list.length > 1).length +
      recorded.filter(({ times }) => times > 1).length,
    rightCredit,
    acted: {
      mistyped: others.filter((o) => o.mistypes).length,
      late: others.filter((o) => o.late).length,
      twice: others.filter((o) => o.twice).length,
      weak: others.filter((o) => o.weak).length,
      lost: calls.filter((c) => c.meant && c.status === 0).length,
    },
    calls,
    limits: [
      {
        what: "Sign-ins from one address, at the firewall",
        used: busiestMinute(calls.filter((c) => c.signsIn).map((c) => c.at)),
        limit: 600,
        per: "a minute",
        past: "refused until the minute is over",
      },
      {
        what: "Sign-in requests from one address, in the app",
        used: watching.most.flood,
        limit: ONE_NETWORK.requestsAMinute,
        per: "a minute",
        past: "refused until the minute is over",
      },
      {
        what: "Wrong passwords from one address",
        used: watching.most.passwords,
        limit: ONE_NETWORK.wrongPasswordsInTenMinutes,
        per: "in 10 minutes",
        past: "nobody there can sign in until they're over",
      },
      {
        what: "QStash messages",
        used: messages() - messagesBefore,
        limit: 1_000,
        per: "a day",
        past: "work for later waits, or the app does it itself",
      },
      {
        what: "Emails",
        used: emails!.rows,
        limit: 2_000,
        per: "a day",
        past: "they wait until the day is over",
      },
      {
        what: "Vercel function calls",
        used: requests,
        limit: 1_000_000,
        per: "a month",
        past: stopsVercel,
      },
      {
        what: "Vercel network requests",
        used: requests + journey.files.count * PEOPLE,
        limit: 1_000_000,
        per: "a month",
        past: stopsVercel,
      },
      {
        what: "Megabytes sent",
        used: Math.ceil(
          (calls.reduce((sum, call) => sum + call.bytes, 0) +
            journey.files.bytes * PEOPLE) /
            1_000_000,
        ),
        limit: 100_000,
        per: "a month",
        past: stopsVercel,
      },
    ],
    notes: [
      options.full
        ? "At a meeting's own pace: 5 minutes to sign in and 2 to check in."
        : "Squeezed into about a minute, so harder than a meeting.",
      ...(strange.length
        ? [`Answers nobody should get: ${[...new Set(strange)].join(", ")}.`]
        : []),
      `The database: at most ${watching.most.connections} connections from the app at once, ${watching.most.running} queries running and ${watching.most.waiting} waiting for another. The longest seen had been running ${watching.most.longestMs} ms.`,
      ...(used && usedBefore
        ? [
            `The server: ${(used.seconds - usedBefore.seconds).toFixed(0)} seconds of processor time in ${busySeconds.toFixed(0)}, and at most ${used.megabytes.toFixed(0)} MB of memory.`,
          ]
        : []),
      `The organiser's screen showed ${screen.shown.length} codes.`,
      `Work queued for later, closing included: ${queued.length ? queued.map((q) => `${q.rows} ${q.kind}`).join(", ") : "none"}.`,
      "Times are this computer's, for every phone but the first. The live site is further from its database, and can start more servers.",
      "Closing tells everyone in the app. Pushes and emails about attendance are off until a member turns them on, as at launch. If everyone did, that's one of each a person, handed to QStash together.",
      "Not counted: calls QStash makes back to the app, retries, PostHog (off here), and the hours the live database would stay awake.",
      "This computer isn't Vercel: the first page after a quiet hour is slower there, while a server starts and the database wakes. Nor is it a phone on campus Wi-Fi.",
    ],
  };
}

// ---- the run ----------------------------------------------------------------

const name = newPostgresName();
const log = join(tmpdir(), `hq-rehearsal-${process.pid}.log`);
let app: ChildProcess | undefined;
let browser: Browser | undefined;
let qstash: Awaited<ReturnType<typeof countingQStash>> | undefined;
let scene: Scene | undefined;
let code = 1;
try {
  await startPostgres(name, ["--publish", "127.0.0.1::5432"], () => stopped);
  const address = postgresURL(
    `127.0.0.1:${docker("port", name, "5432/tcp").out.split(":").pop()}`,
  );
  qstash = await countingQStash();
  const { seen } = qstash;
  const port = await freePort();
  const base = `http://localhost:${port}`;
  // For the app and for this script, which closes the event itself.
  const own = {
    DATABASE_URL: address,
    DATABASE_URL_UNPOOLED: address,
    BETTER_AUTH_SECRET: "rehearsal-only-secret-not-used-anywhere-else",
    BETTER_AUTH_URL: base,
    QSTASH_URL: qstash.url,
    QSTASH_TOKEN: "made-up",
    QSTASH_CURRENT_SIGNING_KEY: "made-up",
    QSTASH_NEXT_SIGNING_KEY: "made-up",
  };
  const env: NodeJS.ProcessEnv = {
    ...PLAIN,
    ...own,
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    // So a warning in its log says where it comes from.
    NODE_OPTIONS: "--trace-deprecation",
    // So its connections can be told from this script's.
    DATABASE_URL: `${address}?application_name=hq`,
    CHAPTER_NAME: "APO",
    CHAPTER_CONTACT_EMAIL: "contact@example.org",
  };
  pnpm(["db:migrate"], env);
  pnpm(["db:seed"], env);
  if (!options.built || !existsSync(".next/BUILD_ID")) pnpm(["build"], env);
  stopIfAsked();

  // This script's own reads and set-up go to the same database.
  Object.assign(process.env, own);
  scene = await setTheScene();

  const next = require.resolve("next/dist/bin/next");
  app = spawn(process.execPath, [next, "start", "--port", String(port)], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const out = createWriteStream(log);
  app.stdout!.pipe(out, { end: false });
  app.stderr!.pipe(out, { end: false });
  for (let tries = 0; ; tries++) {
    stopIfAsked();
    const up = await fetch(base).catch(() => null);
    if (up?.ok) break;
    if (tries > 120 || app.exitCode !== null)
      throw new Error(`The app didn't start. What it said: ${log}`);
    await sleep(500);
  }
  browser = await chromium.launch();
  const result = await rehearse(
    base,
    browser,
    scene,
    () => seen.messages,
    app.pid!,
  );
  const text = report(result);
  console.log(`\n${text}\n\nWhat the app said: ${log}`);
  if (options.out) {
    writeFileSync(options.out, `${text}\n`);
    writeFileSync(`${options.out}.json`, JSON.stringify(result.calls));
  }
  code = wentWell(result) ? 0 : 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
} finally {
  await browser?.close().catch(() => {});
  app?.kill();
  await scene?.db.$client.end().catch(() => {});
  qstash?.close();
  docker("rm", "--force", name);
}
process.exit(code);
