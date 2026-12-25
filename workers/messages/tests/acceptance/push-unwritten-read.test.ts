// A read that is only in memory still counts when a push comes due.
import { runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemberState } from "../../../../lib/messages/contract.ts";
import { checkCall } from "../../../../lib/messages/sign.ts";
import {
  chapter,
  inObject,
  person,
  putSettings,
  SECRETS,
  tokenFor,
  uuid,
  type Person,
} from "./service.ts";
import {
  begin,
  connectWith,
  end,
  newChat,
  read,
  say,
  SECOND,
  startClock,
  tick,
} from "./helpers.ts";

const APP = "https://hq.made-up.test";

type Device = MemberState["devices"][number];
type Push = { devices: Device[]; title: string; body: string; chatId: string };

let calls: Push[][] = [];

beforeEach(async () => {
  await begin();
  startClock();
  calls = [];
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input as RequestInfo, init);
    if (request.url !== `${APP}/api/messages/push`) return real(input, init);
    const body = await request.text();
    expect(
      await checkCall(
        SECRETS,
        { method: "POST", path: "/api/messages/push", body },
        request.headers,
        Date.now(),
      ),
    ).toBe(true);
    calls.push((JSON.parse(body) as { pushes: Push[] }).pushes);
    return Response.json({ gone: [] });
  });
});
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

const device = (): Device => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${uuid()}`,
  p256dh: "made-up-key",
  auth: "made-up-auth",
});
const pushed = (d: Device) => ({ push: true, devices: [d] });

async function as(who: Person) {
  const tab = await connectWith(who, await tokenFor(who));
  expect(
    await tab.ask({
      type: "visible",
      requestId: uuid(),
      visible: false,
      messages: false,
    }),
  ).toMatchObject({ type: "done" });
  return tab;
}

async function run(time: number) {
  vi.setSystemTime(time);
  for (let i = 0; i < 10; i += 1) {
    const due = await inObject((state) => state.storage.getAlarm());
    if (due === null || due > time) return;
    await runDurableObjectAlarm(chapter());
  }
}

describe("A push for a message just read", () => {
  it("Confirm a member who read up to the newest message a moment before the push is not pushed, and one who didn't still is", async () => {
    await putSettings({ version: 1, appUrl: APP, appName: "Made Up App" });
    const [jordan, reader, other] = [
      person("Jordan Lee"),
      person("Maya Chen"),
      person("Sam Park"),
    ];
    const [readerPhone, otherPhone] = [device(), device()];
    const chatId = await newChat(
      [jordan, reader, other],
      {},
      {
        [reader.memberId]: pushed(readerPhone),
        [other.memberId]: pushed(otherPhone),
      },
    );
    const readerTab = await as(reader);
    const writer = await as(jordan);
    await say(writer, chatId, "First");
    const newest = await say(writer, chatId, "Second");

    tick(8 * SECOND);
    await read(readerTab, chatId, newest.id);
    await run(newest.at + 10 * SECOND);

    const endpoints = calls
      .flat()
      .flatMap((p) => p.devices.map((d) => d.endpoint));
    expect(endpoints).not.toContain(readerPhone.endpoint);
    expect(endpoints).toContain(otherPhone.endpoint);
  });
});
