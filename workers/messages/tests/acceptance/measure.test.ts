// What the service reports to PostHog when something in it throws. PostHog is
// faked at `fetch`: nothing leaves this computer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callPath } from "../../../../lib/messages/contract.ts";
import {
  inObject,
  makeChat,
  memberState,
  person,
  putMember,
  putSettings,
  sendCommand,
  signed,
  tokenFor,
  HQ,
} from "./service.ts";
import {
  begin,
  clock,
  connectWith,
  end,
  HOUR,
  MINUTE,
  startClock,
  until,
} from "./helpers.ts";

const ADDRESS = "https://measure.made-up.test";
const TOKEN = "made-up-posthog-token";
const ENDPOINT = "https://push.made-up.test/device/kumquat";
const WORDS = "The password is under the zebrawood bench";
const CHAT_NAME = "Moonlit Owls Committee";

type Report = {
  api_key: string;
  event: string;
  distinct_id: string;
  properties: {
    $exception_list: {
      type: string;
      value: string;
      mechanism: unknown;
      stacktrace: unknown;
    }[];
    $exception_fingerprint: unknown;
  };
};

/** The bodies posted to PostHog, as they were written. */
let posted: string[] = [];
let postedTo = new Set<string>();
let lines: unknown[][] = [];
let answer: () => Response | Promise<Response>;
/** Each test starts hours after the last, so none counts another's reports. */
let tests = 0;
let start = 0;

beforeEach(async () => {
  await begin();
  startClock();
  start = ++tests * HOUR;
  clock(start);
  posted = [];
  postedTo = new Set();
  lines = [];
  answer = () => Response.json({ status: 1 });
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input as RequestInfo, init);
    if (!request.url.startsWith(ADDRESS)) return real(input, init);
    postedTo.add(`${request.method} ${request.url}`);
    posted.push(await request.text());
    return answer();
  });
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => {
      lines.push(args);
    });
  }
});
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

const settings = (version: number, measured: boolean) =>
  putSettings({
    version,
    appUrl: HQ,
    appName: "Made Up App",
    ...(measured && { posthog: { token: TOKEN, address: ADDRESS } }),
  });

const reports = () => posted.map((body) => JSON.parse(body) as Report);
const where = () =>
  reports().map((r) => r.properties.$exception_list[0]!.value);

async function world() {
  const [a, b] = [
    person("Quillon Vantablack"),
    person("Persimmon Delacroix"),
  ] as const;
  const chatId = await makeChat([a, b], { name: CHAT_NAME });
  await putMember(a, {
    version: 2,
    devices: [{ endpoint: ENDPOINT, p256dh: "made-up-key", auth: "made-up" }],
  });
  const ids: string[] = [a.memberId, b.memberId, chatId];

  /** An error whose message and stack hold what was being saved. */
  const breaks = (table: "messages" | "members", said: string) =>
    inObject((state) => {
      state.storage.sql.exec(`DROP TRIGGER IF EXISTS made_up_${table}`);
      state.storage.sql.exec(
        `CREATE TRIGGER made_up_${table} BEFORE INSERT ON ${table}
         BEGIN SELECT RAISE(ABORT, '${said} ${WORDS} ${a.name} ${a.memberId}\n    at ${b.name} (${ENDPOINT}:1:1)\n    at ${CHAT_NAME} ${chatId}'); END`,
      );
    });

  const mends = (table: "messages" | "members") =>
    inObject((state) => {
      state.storage.sql.exec(`DROP TRIGGER made_up_${table}`);
    });

  /** A member's message that fails to save, and the answer they get. */
  async function failedSend(said = "made-up failure") {
    await breaks("messages", said);
    const tab = await connectWith(a, await tokenFor(a));
    const command = sendCommand(chatId, WORDS);
    ids.push(command.messageId);
    expect(await tab.ask(command)).toMatchObject({
      type: "refused",
      why: "failed",
    });
    await mends("messages");
    return tab;
  }

  /** One of HQ's calls that fails to save, and the answer it gets. */
  async function failedCall() {
    await breaks("members", "made-up failure");
    const response = await signed(
      "PUT",
      callPath("member", a.memberId),
      memberState(a, { version: 9 }),
    );
    expect(response.status).toBe(503);
    await mends("members");
  }

  const secrets = () => [
    WORDS,
    "zebrawood",
    a.name,
    b.name,
    "Quillon",
    "Persimmon",
    CHAT_NAME,
    ENDPOINT,
    "kumquat",
    ...ids,
  ];
  return { failedSend, failedCall, secrets };
}

describe("The service's own errors", () => {
  it("Confirm a failure is reported with where it happened and nothing that was being handled", async () => {
    await settings(1, true);
    const { failedSend, failedCall, secrets } = await world();

    await failedSend();
    await until(() => posted.length === 1, "the report of the command");
    await failedCall();
    await until(() => posted.length === 2, "the report of HQ's call");

    expect([...postedTo]).toEqual([`POST ${ADDRESS}/i/v0/e/`]);
    for (const report of reports()) {
      expect(report).toMatchObject({ api_key: TOKEN, event: "$exception" });
      expect(report.distinct_id).toEqual(expect.any(String));
      const [error] = report.properties.$exception_list;
      expect(error!.type).toEqual(expect.any(String));
      expect(error!.mechanism).toBeDefined();
      expect(error!.stacktrace).toBeDefined();
      expect(report.properties.$exception_fingerprint).toBeTruthy();
    }
    expect(where()[0]).toBe("command send");
    expect(where()[1]).not.toBe("command send");
    expect(reports()[1]!.properties.$exception_fingerprint).not.toEqual(
      reports()[0]!.properties.$exception_fingerprint,
    );
    const everything = posted.join("\n");
    for (const secret of secrets()) expect(everything).not.toContain(secret);
  });

  it("Confirm the same failure isn't reported twice within 10 minutes, and is the same one later whatever its message", async () => {
    await settings(1, true);
    const { failedSend, failedCall } = await world();
    await failedSend("first made-up failure");
    await until(() => posted.length === 1, "the first report");

    clock(start + 9 * MINUTE);
    await failedSend("second made-up failure");
    // A different failure is reported, so a repeat would have been by now.
    await failedCall();
    await until(() => posted.length >= 2, "the other report");
    expect(where().filter((at) => at === "command send")).toHaveLength(1);

    clock(start + 11 * MINUTE);
    await failedSend("third made-up failure");
    await until(() => posted.length === 3, "the report after 10 minutes");
    expect(where()[2]).toBe("command send");
    expect(reports()[2]!.properties.$exception_fingerprint).toEqual(
      reports()[0]!.properties.$exception_fingerprint,
    );
  });

  it("Confirm without PostHog in its settings the service reports nothing", async () => {
    await settings(1, false);
    const { failedSend, failedCall } = await world();
    await failedSend();

    // Once it has PostHog, the next failure is the first thing it sends.
    await settings(2, true);
    await failedCall();
    await until(() => posted.length >= 1, "a report");
    expect(posted).toHaveLength(1);
    expect(where()[0]).not.toBe("command send");
  });

  it.each([
    ["refuses", () => new Response(null, { status: 500 })],
    ["can't be reached", () => Promise.reject(new Error("made-up offline"))],
    ["never answers", () => new Promise<Response>(() => {})],
  ])(
    "Confirm a member and HQ are answered as usual and nothing more is logged when PostHog %s",
    async (_, how) => {
      answer = how;
      await settings(1, true);
      const { failedSend, failedCall } = await world();
      lines = [];

      const tab = await failedSend();
      await until(() => posted.length === 1, "the report of the command");
      await failedCall();
      await until(() => posted.length === 2, "the report of HQ's call");
      await tab.caughtUp();

      // One line for each of the two failures, as without PostHog.
      expect(lines).toHaveLength(2);
      expect(JSON.stringify(lines)).not.toMatch(
        /posthog|measure\.made-up|made-up offline/i,
      );
    },
  );
});
