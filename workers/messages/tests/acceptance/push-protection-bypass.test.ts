// The key a preview copy of the app gives the service so its calls get past
// the preview's protection. HQ is faked at `fetch`: nothing is ever pushed.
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
  type Tab,
} from "./service.ts";
import {
  begin,
  connectWith,
  end,
  newChat,
  say,
  SECOND,
  startClock,
  until,
} from "./helpers.ts";

const APP = "https://hq-made-up-branch.preview.test";
const HEADER = "x-vercel-protection-bypass";
const KEY = "made-up-bypass-value-for-tests-0123";

type Device = MemberState["devices"][number];
let seen: Headers[] = [];

beforeEach(async () => {
  await begin();
  startClock();
  seen = [];
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input as RequestInfo, init);
    if (request.url !== `${APP}/api/messages/push`) return real(input, init);
    seen.push(request.headers);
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

async function as(who: Person): Promise<Tab> {
  const tab = await connectWith(who, await tokenFor(who));
  await tab.ask({
    type: "visible",
    requestId: uuid(),
    visible: false,
    messages: false,
  });
  return tab;
}

/** One message to someone with push on, and the push call it makes. */
async function onePush() {
  const before = seen.length;
  const [jordan, me] = [person("Jordan Lee"), person("Maya Chen")];
  const chatId = await newChat(
    [jordan, me],
    { kind: "direct", name: null },
    { [me.memberId]: { push: true, devices: [device()] } },
  );
  const sent = await say(await as(jordan), chatId, "Hello");
  vi.setSystemTime(sent.at + 10 * SECOND);
  for (let i = 0; i < 10; i += 1) {
    const due = await inObject((state) => state.storage.getAlarm());
    if (due === null || due > sent.at + 10 * SECOND) break;
    await runDurableObjectAlarm(chapter());
  }
  await until(() => seen.length === before + 1, "the push call");
  return seen[before]!;
}

describe("The app's protection bypass key", () => {
  it("Confirm every call to the app carries the key once the settings hold it", async () => {
    await putSettings({
      version: 1,
      appUrl: APP,
      appName: "Made Up App",
      appBypass: KEY,
    });
    expect((await onePush()).get(HEADER)).toBe(KEY);
  });

  it("Confirm no call carries the header when the settings hold no key", async () => {
    await putSettings({ version: 1, appUrl: APP, appName: "Made Up App" });
    expect((await onePush()).has(HEADER)).toBe(false);
  });

  it("Confirm a later settings version without the key takes it away", async () => {
    await putSettings({
      version: 1,
      appUrl: APP,
      appName: "Made Up App",
      appBypass: KEY,
    });
    expect((await onePush()).get(HEADER)).toBe(KEY);
    await putSettings({ version: 2, appUrl: APP, appName: "Made Up App" });
    expect((await onePush()).has(HEADER)).toBe(false);
  });
});
