// How many calendar invitations Google lets the chapter's calendar account send
// before refusing, and whether two calendar permissions are enough, as the
// command-line check finds out. Runs against the app's own made-up Google, which
// keeps what it's told in a test database: any call that gets past it fails.
import { afterEach, describe, expect, it, vi } from "vitest";
import { pinClock, unpinClock } from "../../server/clock.ts";
import { RETURN_ADDRESS as RETURN } from "../../server/google/approval.ts";
import {
  invitationTestCommand,
  runInvitationTest,
} from "../../server/google/invite-limit.ts";
import { createMocks, type Mocks } from "../../server/mocks/index.ts";
import { mockSettings } from "../../server/mocks/settings.ts";
import { createTestDb } from "../support/db.ts";

const HQ = "http://localhost:3000";
const ADDRESS = "tester@example.net";
/** Only the given address with something added after a plus. */
const PLUS_ADDRESS = /^tester\+[^@+]+@example\.net$/;
const SCOPE = "https://www.googleapis.com/auth/";
const BOTH = ["calendar.app.created", "calendar.acls"];
/** No address, link or token may be in what the person is shown. */
const PRIVATE = /@|https?:|made-up-(internal|members)-/;

const open: { close: () => Promise<void> }[] = [];
let network: ReturnType<typeof vi.fn> | undefined;
afterEach(async () => {
  unpinClock();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  while (open.length) await open.pop()!.close();
  if (network) expect(network).not.toHaveBeenCalled();
});

/**
 * The made-up Google, and an access token its calendar account gave for only
 * `permissions`. `beforeBatch` runs before the event of that number that has
 * more than one guest.
 */
async function google(
  permissions: string[] = BOTH,
  beforeBatch: (number: number, mocks: Mocks) => Promise<void> = async () => {},
) {
  pinClock(new Date());
  const t = await createTestDb();
  open.push(t);
  vi.stubEnv("APP_STAND_IN", "1");
  vi.stubEnv("APP_MOCKS", "1");
  vi.stubEnv("BETTER_AUTH_URL", HQ);
  for (const [name, value] of Object.entries(
    mockSettings({ APP_MOCKS: "1", BETTER_AUTH_URL: HQ }),
  )) {
    vi.stubEnv(name, value);
  }
  const mocks: Mocks = createMocks({
    db: () => t.db,
    callHQ: async () => new Response(null, { status: 200 }),
    pause: async () => {},
  });
  open.push({ close: mocks.settled });
  network = vi.fn(async (): Promise<Response> => {
    throw new Error("A call got past the made-up Google.");
  });
  vi.stubGlobal("fetch", network);

  const scopes = permissions.map((name) => `${SCOPE}${name}`);
  const query = new URLSearchParams({
    client_id: process.env.GOOGLE_INTERNAL_CLIENT_ID!,
    redirect_uri: RETURN,
    scope: ["openid", "email", ...scopes].join(" "),
    access_type: "offline",
  });
  const back = new URL(
    await mocks.googleSignIn.decide(query, {
      decision: "allow",
      email: "hq-calendar@example.test",
      allowed: scopes,
    }),
  );
  const answer = await mocks.fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: back.searchParams.get("code")!,
      redirect_uri: RETURN,
      client_id: process.env.GOOGLE_INTERNAL_CLIENT_ID!,
      client_secret: process.env.GOOGLE_INTERNAL_CLIENT_SECRET!,
    }),
  });
  const { access_token } = (await answer.json()) as { access_token: string };

  const batches: { guests: number; sendUpdates: string | null }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (/\/events(\/[^/?]+)?(\?|$)/.test(request.url)) {
      const text = await request.clone().text();
      const sent = text ? (JSON.parse(text).attendees?.length ?? 0) : 0;
      if (sent > 1) {
        batches.push({
          guests: sent,
          sendUpdates: new URL(request.url).searchParams.get("sendUpdates"),
        });
        await beforeBatch(batches.length, mocks);
      }
    }
    return mocks.fetch(request);
  };

  return {
    accessToken: access_token,
    scopes,
    batches,
    fetch,
    sleep: async () => {},
    emails: () => mocks.chapterCalendars.emails(),
    calendars: () => mocks.chapterCalendars.calendars(),
  };
}

const results = (steps: { step: string; result: string }[]) =>
  steps.map(({ step, result }) => `${step} ${result}`);
const states = (calendars: { state: string }[]) =>
  calendars.map((calendar) => calendar.state);

describe("the calendar invitation test", () => {
  it("Confirm that with the two calendar permissions every step works and all guests are invited in batches of 10, to plus-addresses of the given address only", async () => {
    const { accessToken, batches, emails, calendars, ...deps } = await google();
    const report = await runInvitationTest(
      { accessToken, address: ADDRESS, guests: 25 },
      deps,
    );

    expect(results(report.steps)).toEqual([
      "make worked",
      "public worked",
      "event worked",
      "share worked",
      "delete worked",
    ]);
    expect(report).toMatchObject({
      guests: 25,
      invited: 25,
      batches: 3,
      stopped: null,
      interrupted: false,
      calendarLeft: false,
    });
    expect(batches).toEqual(
      [10, 10, 5].map((guests) => ({ guests, sendUpdates: "all" })),
    );

    const sent = await emails();
    expect(
      sent.map((email) => email.to).filter((to) => !PLUS_ADDRESS.test(to)),
    ).toEqual([]);
    expect(
      new Set(
        sent
          .filter((email) => email.why === "invited")
          .map((email) => email.to),
      ).size,
    ).toBeGreaterThanOrEqual(25);
    expect(states(await calendars())).toEqual(["deleted"]);
    expect(JSON.stringify(report)).not.toMatch(PRIVATE);
  });

  it("Confirm a refused step is named with Google's reason, the later steps are not tried and the calendar is still deleted", async () => {
    // Without the sharing permission, making the calendar public is refused.
    const { accessToken, emails, calendars, ...deps } = await google([
      "calendar.app.created",
    ]);
    const report = await runInvitationTest(
      { accessToken, address: ADDRESS, guests: 25 },
      deps,
    );

    expect(results(report.steps)).toEqual([
      "make worked",
      "public failed",
      "event not-tried",
      "share not-tried",
      "delete worked",
    ]);
    expect(report.steps[1]!.refusal).toMatchObject({
      status: 403,
      reason: "insufficientPermissions",
      message: "Insufficient Permission",
    });
    expect(report).toMatchObject({
      invited: 0,
      batches: 0,
      calendarLeft: false,
    });
    expect(await emails()).toEqual([]);
    expect(states(await calendars())).toEqual(["deleted"]);
  });

  it("Confirm an invitation limit partway reports how many guests went through and Google's reason, stops inviting and deletes the calendar", async () => {
    const { accessToken, batches, calendars, ...deps } = await google(
      BOTH,
      async (number, mocks) => {
        if (number === 3)
          await mocks.setFailure("chapter-calendars", "invitations-limit");
      },
    );
    const report = await runInvitationTest(
      { accessToken, address: ADDRESS, guests: 50 },
      deps,
    );

    expect(report).toMatchObject({
      guests: 50,
      invited: 20,
      interrupted: false,
      calendarLeft: false,
      stopped: {
        status: 403,
        reason: "quotaExceeded",
        message: "Calendar usage limits exceeded.",
      },
    });
    // Each batch has 10, and the two after the refused one are never sent.
    expect(report.steps.at(-1)).toMatchObject({
      step: "delete",
      result: "worked",
    });
    const [calendar] = await calendars();
    expect(calendar!.state).toBe("deleted");
    expect(
      calendar!.events.filter((event) => event.guests.length > 1),
    ).toHaveLength(2);
    expect(batches.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(report)).not.toMatch(PRIVATE);
  });

  it("Confirm asking it to stop ends the inviting and still deletes the calendar", async () => {
    const { accessToken, batches, calendars, ...deps } = await google();
    const report = await runInvitationTest(
      { accessToken, address: ADDRESS, guests: 50 },
      { ...deps, shouldStop: () => batches.length >= 2 },
    );

    expect(report).toMatchObject({
      invited: 20,
      batches: 2,
      interrupted: true,
      stopped: null,
      calendarLeft: false,
    });
    expect(batches).toHaveLength(2);
    expect(states(await calendars())).toEqual(["deleted"]);
  });
});

describe("the calendar invitation command", () => {
  /** Runs the command with these typed answers, noting what it asks and prints. */
  async function command(
    app: Awaited<ReturnType<typeof google>>,
    answers: string[],
  ) {
    const asked: string[] = [];
    const printed: string[] = [];
    const ran = await invitationTestCommand(
      {
        accessToken: app.accessToken,
        accountEmail: "hq-calendar@chapter.example.org",
        scopes: app.scopes,
        ask: async (question) => {
          asked.push(question);
          return answers[asked.length - 1] ?? "";
        },
        print: (line) => void printed.push(line),
      },
      { fetch: app.fetch },
    );
    return { ran, asked, printed: printed.join("\n") };
  }

  it("Confirm it asks for an address and a number, says how many emails that is, and after yes shows the granted permissions and Google's reason without any address, token or link", async () => {
    const app = await google();
    const worked = await command(app, [ADDRESS, "25", "yes"]);

    expect(worked.ran).toBe(true);
    expect([worked.printed, ...worked.asked].join("\n")).toMatch(/\b27\b/);
    expect(app.batches.map((batch) => batch.guests)).toEqual([10, 10, 5]);
    for (const permission of BOTH) expect(worked.printed).toContain(permission);
    expect(worked.printed).not.toMatch(PRIVATE);

    const short = await google(["calendar.app.created"]);
    const refused = await command(short, [ADDRESS, "25", "yes"]);
    expect(refused.printed).toContain("calendar.app.created");
    expect(refused.printed).not.toContain("calendar.acls");
    expect(refused.printed).toContain("insufficientPermissions");
    expect(refused.printed).not.toMatch(PRIVATE);
  });

  it("Confirm when the test calendar can't be deleted, it says the calendar may still be there and that the test didn't pass", async () => {
    const app = await google();
    const { ran, printed } = await command(
      {
        ...app,
        fetch: async (input, init) =>
          init?.method === "DELETE"
            ? Response.json({ error: { message: "No." } }, { status: 403 })
            : app.fetch(input, init),
      },
      [ADDRESS, "5", "yes"],
    );

    expect(ran).toBe(false);
    expect(printed).toContain("may still be there");
    expect(states(await app.calendars())).not.toContain("deleted");
    expect(printed).not.toMatch(PRIVATE);
  });

  it("Confirm it sends nothing without a yes, for a number outside 1 to 300, or for an address that is unusable or on the chapter's own domain", async () => {
    const app = await google();

    await command(app, [ADDRESS, "25", "no"]);
    for (const [address, guests] of [
      [ADDRESS, "0"],
      [ADDRESS, "301"],
      [ADDRESS, "2.5"],
      [ADDRESS, "many"],
      ["not an address", "25"],
      ["tester+mine@example.net", "25"],
      ["someone@chapter.example.org", "25"],
      ["someone@example.org", "25"],
      ["someone@mail.chapter.example.org", "25"],
    ] as const) {
      const { ran } = await command(app, [address, guests, "yes"]);
      expect(ran, `${address} ${guests}`).toBe(false);
    }

    expect(await app.calendars()).toEqual([]);
    expect(await app.emails()).toEqual([]);
  });
});
