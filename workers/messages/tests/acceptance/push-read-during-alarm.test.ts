// A read that arrives while the alarm is waiting on HQ still counts for the pushes it does next.
import { runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemberState } from "../../../../lib/messages/contract.ts";
import {
  chapter,
  inObject,
  person,
  putSettings,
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
let holdChat: string | null = null;
let arrived = false;
let release: (() => void) | null = null;
let held: Promise<void> | null = null;

beforeEach(async () => {
  await begin();
  startClock();
  calls = [];
  holdChat = null;
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input as RequestInfo, init);
    if (request.url !== `${APP}/api/messages/push`) return real(input, init);
    const pushes = (JSON.parse(await request.text()) as { pushes: Push[] })
      .pushes;
    calls.push(pushes);
    if (holdChat !== null && pushes.some((p) => p.chatId === holdChat)) {
      holdChat = null;
      arrived = true;
      await held;
    }
    return Response.json({ gone: [] });
  });
});
afterEach(() => {
  release?.();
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

describe("A push for a message read while the alarm is busy", () => {
  it("Confirm a member who reads a chat's newest message while HQ is sending another chat's push is not pushed about it, and one who didn't still is", async () => {
    await putSettings({ version: 1, appUrl: APP, appName: "Made Up App" });
    const [jordan, first, reader, other] = [
      person("Jordan Lee"),
      person("Ana Ruiz"),
      person("Maya Chen"),
      person("Sam Park"),
    ];
    const [firstPhone, readerPhone, otherPhone] = [
      device(),
      device(),
      device(),
    ];
    const chatOne = await newChat(
      [jordan, first],
      {},
      {
        [first.memberId]: pushed(firstPhone),
      },
    );
    const chatTwo = await newChat(
      [jordan, reader, other],
      {},
      {
        [reader.memberId]: pushed(readerPhone),
        [other.memberId]: pushed(otherPhone),
      },
    );
    const readerTab = await as(reader);
    const writer = await as(jordan);
    await say(writer, chatOne, "Hello first");
    const newest = await say(writer, chatTwo, "Hello second");
    const due = newest.at + 10 * SECOND;
    tick(11 * SECOND);

    held = new Promise<void>((resolve) => (release = resolve));
    arrived = false;
    holdChat = chatOne;
    vi.setSystemTime(due);
    const alarm = runDurableObjectAlarm(chapter());
    await vi.waitFor(() => expect(arrived).toBe(true), { timeout: 4_000 });

    // The alarm is waiting on HQ for the first chat; the read is only in memory.
    await read(readerTab, chatTwo, newest.id);
    release?.();
    await alarm;
    for (let i = 0; i < 10; i += 1) {
      const next = await inObject((state) => state.storage.getAlarm());
      if (next === null || next > due) break;
      await runDurableObjectAlarm(chapter());
    }

    const endpoints = calls
      .flat()
      .flatMap((p) => p.devices.map((d) => d.endpoint));
    expect(endpoints).toContain(firstPhone.endpoint);
    expect(endpoints).toContain(otherPhone.endpoint);
    expect(endpoints).not.toContain(readerPhone.endpoint);
    const seat = await inObject((state) =>
      state.storage.sql
        .exec<{ push_step: number; pushed_at: number | null }>(
          "SELECT push_step, pushed_at FROM seats WHERE member_id = ? AND chat_id = ?",
          reader.memberId,
          chatTwo,
        )
        .one(),
    );
    expect(seat).toEqual({ push_step: 0, pushed_at: null });
  });
});
