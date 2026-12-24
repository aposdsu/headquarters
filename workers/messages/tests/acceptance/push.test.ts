// Pushes for messages nobody has on screen, and who has unread messages for the
// morning email. HQ is faked at `fetch`: nothing is ever pushed or emailed.
import { runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callPath,
  type Command,
  type MemberState,
} from "../../../../lib/messages/contract.ts";
import { checkCall } from "../../../../lib/messages/sign.ts";
import {
  chapter,
  inObject,
  person,
  putMember,
  putSettings,
  SECRETS,
  sendCommand,
  signed,
  tokenFor,
  uuid,
  type Person,
  type Tab,
} from "./service.ts";
import {
  begin,
  chatOf,
  connectWith,
  end,
  MINUTE,
  newChat,
  putChat,
  read,
  say,
  seat,
  SECOND,
  startClock,
  tick,
  until,
} from "./helpers.ts";

const APP = "https://hq.made-up.test";

type Device = MemberState["devices"][number];
type Push = {
  devices: Device[];
  title: string;
  body: string;
  chatId: string;
};

let calls: { pushes: Push[]; signed: boolean }[] = [];
let answer: () => Response;
let start = 0;

beforeEach(async () => {
  await begin();
  start = startClock();
  calls = [];
  answer = () => Response.json({ gone: [] });
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input as RequestInfo, init);
    if (request.url !== `${APP}/api/messages/push`) return real(input, init);
    const body = await request.text();
    calls.push({
      pushes: (JSON.parse(body) as { pushes: Push[] }).pushes,
      signed:
        request.method === "POST" &&
        (await checkCall(
          SECRETS,
          { method: "POST", path: "/api/messages/push", body },
          request.headers,
          Date.now(),
        )),
    });
    return answer();
  });
});
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

const settings = () =>
  putSettings({ version: 1, appUrl: APP, appName: "Made Up App" });

const device = (): Device => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${uuid()}`,
  p256dh: "made-up-key",
  auth: "made-up-auth",
});
const pushed = (devices = [device()], over: Partial<MemberState> = {}) => ({
  push: true,
  devices,
  ...over,
});

async function as(who: Person, visible = false): Promise<Tab> {
  const tab = await connectWith(who, await tokenFor(who));
  const answered = await tab.ask({
    type: "visible",
    requestId: uuid(),
    visible,
    messages: visible,
  });
  expect(answered).toMatchObject({ type: "done" });
  return tab;
}

/** Moves the clock here and runs whatever alarm has come due by then. */
async function run(time: number) {
  vi.setSystemTime(time);
  for (let i = 0; i < 10; i += 1) {
    const due = await inObject((state) => state.storage.getAlarm());
    if (due === null || due > time) return;
    await runDurableObjectAlarm(chapter());
  }
}

const sentTo = (from = 0) =>
  calls
    .slice(from)
    .flatMap((c) => c.pushes)
    .flatMap((p) => p.devices.map((d) => d.endpoint))
    .sort();

async function pair() {
  const [jordan, me] = [person("Jordan Lee"), person("Maya Chen")];
  const phone = device();
  const chatId = await newChat(
    [jordan, me],
    { kind: "direct", name: null },
    {
      [me.memberId]: pushed([phone]),
    },
  );
  return { jordan, me, phone, chatId };
}

async function silently(tab: Tab, chatId: string, text: string) {
  tick();
  expect(
    await tab.ask({ ...sendCommand(chatId, text), silent: true }),
  ).toMatchObject({ type: "sent" });
}

describe("A push", () => {
  it("Confirm 10 seconds after a message one signed call says who wrote or which group, never what", async () => {
    await settings();
    const { jordan, phone, chatId } = await pair();
    const [ana, ben] = [person("Ana Ruiz"), person("Ben Ito")];
    const groups: string[] = [];
    for (const name of ["Spring formal", null]) {
      groups.push(
        await newChat(
          [jordan, ana, ben],
          { name },
          {
            [ana.memberId]: pushed(),
          },
        ),
      );
    }
    const tab = await as(jordan);
    const sent = await say(tab, chatId, "Zebra crossing at nine");

    await run(sent.at + 9 * SECOND);
    expect(calls).toEqual([]);
    await run(sent.at + 10 * SECOND);
    await until(() => calls.length === 1, "the push call");
    expect(calls[0]).toEqual({
      signed: true,
      pushes: [
        {
          devices: [phone],
          title: "Made Up App",
          body: "Jordan Lee sent you a message.",
          chatId,
        },
      ],
    });
    expect(JSON.stringify(calls)).not.toContain("Zebra");

    for (const group of groups) await say(tab, group, "Zebra again");
    await run(Date.now() + 10 * SECOND);
    await until(
      () => calls.slice(1).flatMap((c) => c.pushes).length === 2,
      "the group pushes",
    );
    const bodies = new Map(
      calls.flatMap((c) => c.pushes).map((p) => [p.chatId, p.body]),
    );
    expect(bodies.get(groups[0]!)).toBe("New messages in Spring formal.");
    expect(bodies.get(groups[1]!)).toBe("New messages in a group chat.");
  });

  it("Confirm only someone with push on, a device, nothing on screen, the chat unmuted and no block gets it", async () => {
    await settings();
    const jordan = person("Jordan Lee");
    const [good, off, none, looking, muted, gone, barred, blocker] = Array.from(
      { length: 8 },
      () => person(),
    );
    const phone = device();
    const states = {
      [good!.memberId]: pushed([phone]),
      [off!.memberId]: pushed([device()], { push: false }),
      [none!.memberId]: pushed([]),
      [looking!.memberId]: pushed(),
      [muted!.memberId]: pushed(),
      [gone!.memberId]: pushed(),
      [barred!.memberId]: pushed([device()], { mayUse: false }),
      [blocker!.memberId]: pushed([device()], { blocked: [jordan.memberId] }),
    };
    const everyone = [
      jordan,
      good!,
      off!,
      none!,
      looking!,
      muted!,
      gone!,
      barred!,
      blocker!,
    ];
    const chatId = uuid();
    for (const one of everyone) await putMember(one, states[one.memberId]);
    await putChat(
      chatId,
      chatOf(
        everyone.map((one) =>
          one === gone
            ? seat(one, {
                inChat: false,
                leftHow: "left",
                periods: [{ from: 1_000, until: start }],
              })
            : seat(one),
        ),
      ),
    );
    await as(looking!, true);
    const quiet = await as(muted!);
    await quiet.ask({
      type: "mute",
      requestId: uuid(),
      chatId,
      until: "for-good",
      mentions: false,
    });

    const sent = await say(await as(jordan), chatId, "Hello");
    await run(sent.at + 10 * SECOND);
    await until(() => calls.length === 1, "the push call");
    expect(sentTo()).toEqual([phone.endpoint]);
  });

  it("Confirm nothing is pushed for a message read, deleted, removed, blocked or barred within the 10 seconds, or sent silently", async () => {
    await settings();
    const chats = [];
    for (let i = 0; i < 5; i += 1) chats.push(await pair());
    const [wasRead, deleted, blocked, barred, silent] = chats;
    // Only in a chapter chat can an admin take someone's message away.
    const [jordan, me] = [person("Jordan Lee"), person("Maya Chen")];
    const chapterChat = uuid();
    await putMember(jordan);
    await putMember(me, pushed());
    await putChat(
      chapterChat,
      chatOf(
        [
          // In a chapter chat HQ sends what each person may do.
          seat(jordan, { lets: ["write"] }),
          seat(me, { isAdmin: true, lets: ["write", "remove"] }),
        ],
        {
          kind: "chapter",
          settings: {
            write: "everyone",
            react: "everyone",
            add: "everyone",
            pin: "admins",
            remove: "admins",
            edit: "admins",
          },
        },
      ),
    );
    const removed = { jordan, me, phone: device(), chatId: chapterChat };
    chats.push(removed);
    const tabs = new Map<object, Tab>();
    for (const one of chats) tabs.set(one, await as(one.jordan));

    const said = new Map<object, string>();
    for (const one of [wasRead!, deleted!, blocked!, barred!, removed]) {
      said.set(one, (await say(tabs.get(one)!, one.chatId, "Hello")).id);
    }
    await silently(tabs.get(silent!)!, silent!.chatId, "Hush");

    await read(await as(wasRead!.me), wasRead!.chatId, said.get(wasRead!)!);
    const take = async (tab: Tab, type: string, one: typeof wasRead) =>
      expect(
        await tab.ask({
          type,
          requestId: uuid(),
          chatId: one!.chatId,
          messageId: said.get(one!)!,
        } as unknown as Command),
        type,
      ).toMatchObject({ type: "done" });
    await take(tabs.get(deleted!)!, "delete", deleted);
    await take(await as(removed.me), "remove", removed);
    await putMember(blocked!.me, {
      version: 2,
      ...pushed([blocked!.phone], { blocked: [blocked!.jordan.memberId] }),
    });
    await putMember(barred!.jordan, { version: 2, maySend: false });

    await run(Date.now() + MINUTE);
    await run(Date.now() + 10 * MINUTE);
    expect(calls).toEqual([]);
    const list = await (
      await as(silent!.me)
    ).ask({
      type: "list",
      requestId: uuid(),
    });
    expect(list).toMatchObject({ unread: 1 });
  });

  it("Confirm the waits grow to 3 hours while the chat stays unread, and reading it starts them over", async () => {
    await settings();
    const { jordan, me, chatId } = await pair();
    const write = async () => say(await as(jordan), chatId, "Hello");
    const first = await write();
    await run(first.at + 10 * SECOND);
    await until(() => calls.length === 1, "the first push");
    let last = Date.now();

    for (const wait of [5, 10, 20, 40, 60, 180, 180]) {
      const before = calls.length;
      await write();
      await run(last + wait * MINUTE - 2 * SECOND);
      expect(calls.length, `before ${wait} minutes`).toBe(before);
      last += wait * MINUTE + SECOND;
      await run(last);
      await until(() => calls.length === before + 1, `after ${wait} minutes`);
    }

    const newest = await write();
    await read(await as(me), chatId, newest.id);
    const before = calls.length;
    const next = await write();
    await run(next.at + 10 * SECOND);
    await until(() => calls.length === before + 1, "a push after reading");
  });

  it("Confirm a message to 150 people makes one call with 150 devices", async () => {
    await settings();
    const jordan = person("Jordan Lee");
    const others = Array.from({ length: 150 }, () => person());
    const states = Object.fromEntries(
      others.map((one) => [one.memberId, pushed()]),
    );
    const chatId = await newChat([jordan, ...others], {}, states);
    const sent = await say(await as(jordan), chatId, "Hello");
    await run(sent.at + 10 * SECOND);
    await until(() => calls.length === 1, "the push call");
    expect(new Set(sentTo()).size).toBe(150);
  });

  it("Confirm a failed call is tried 3 times in all, then dropped", async () => {
    await settings();
    answer = () => new Response("no", { status: 500 });
    const { jordan, chatId } = await pair();
    const sent = await say(await as(jordan), chatId, "Hello");
    await run(sent.at + 10 * SECOND);
    for (const tries of [1, 2, 3]) {
      await until(() => calls.length === tries, `try ${tries}`);
      await run(Date.now() + 2 * MINUTE);
    }
    await run(Date.now() + 10 * MINUTE);
    expect(calls.length).toBe(3);
  });

  it("Confirm a device HQ says is gone isn't used again, even when HQ sends it again", async () => {
    await settings();
    const [jordan, me] = [person("Jordan Lee"), person("Maya Chen")];
    const [dead, alive] = [device(), device()];
    const chatId = await newChat(
      [jordan, me],
      {},
      {
        [me.memberId]: pushed([dead, alive]),
      },
    );
    answer = () => Response.json({ gone: [dead.endpoint] });
    const first = await say(await as(jordan), chatId, "Hello");
    await run(first.at + 10 * SECOND);
    await until(() => calls.length === 1, "the first push");

    const again = await signed("PUT", callPath("member", me.memberId), {
      version: 2,
      name: me.name,
      mayUse: true,
      maySend: true,
      showSeen: true,
      showOnline: true,
      blocked: [],
      ...pushed([dead, alive]),
    });
    expect(await again.json()).toMatchObject({ gone: [dead.endpoint] });

    await say(await as(jordan), chatId, "Hello again");
    await run(Date.now() + 6 * MINUTE);
    await until(() => calls.length === 2, "the second push");
    expect(sentTo(1)).toEqual([alive.endpoint]);
  });

  it("Confirm nothing is called while the app's address isn't known", async () => {
    const { jordan, chatId } = await pair();
    const sent = await say(await as(jordan), chatId, "Hello");
    await run(sent.at + MINUTE);
    expect(calls).toEqual([]);
  });
});

describe("Who has unread messages to be emailed about", () => {
  it("Confirm it names who wrote, newest first, leaves out what's quiet, and never answers the same messages twice", async () => {
    const [me, jordan, ana, blocked] = [
      person("Maya Chen"),
      person("Jordan Lee"),
      person("Ana Ruiz"),
      person("Sam Poe"),
    ];
    const mine = { [me.memberId]: { blocked: [blocked.memberId] } };
    const [one, two, muted, archived, hushed, fromBlocked] = [
      await newChat([me, jordan], {}, mine),
      await newChat([me, ana], {}, mine),
      await newChat([me, blocked, jordan], {}, mine),
      await newChat([me, blocked, ana], {}, mine),
      await newChat([me, jordan, ana], {}, mine),
      await newChat([me, blocked], {}, mine),
    ];
    const [j, a, b, tab] = [
      await as(jordan),
      await as(ana),
      await as(blocked),
      await as(me),
    ];
    await say(j, muted!, "Muted");
    await say(a, archived!, "Archived");
    await silently(j, hushed!, "Hush");
    await say(b, fromBlocked!, "Blocked");
    await tab.ask({
      type: "mute",
      requestId: uuid(),
      chatId: muted!,
      until: "for-good",
      mentions: true,
    });
    await tab.ask({
      type: "archive",
      requestId: uuid(),
      chatId: archived!,
      archived: true,
    });
    await say(j, one!, "Hello");
    const newest = await say(a, two!, "Hi");

    const unread = async () =>
      (
        await signed("POST", callPath("unread"), {
          memberIds: [me.memberId, jordan.memberId],
        })
      ).json() as Promise<{ members: { memberId: string; upTo: number }[] }>;
    const due = (await unread()).members.filter(
      (m) => m.memberId === me.memberId,
    );
    expect(due).toEqual([
      {
        memberId: me.memberId,
        chats: 2,
        from: [ana.memberId, jordan.memberId],
        upTo: newest.at,
      },
    ]);

    const told = await signed("POST", callPath("unread-emailed"), {
      members: [{ memberId: me.memberId, upTo: newest.at }],
    });
    expect(told.status).toBe(200);
    const after = async () =>
      (await unread()).members.filter((m) => m.memberId === me.memberId);
    expect(await after()).toEqual([]);

    const later = await say(j, one!, "One more");
    expect(await after()).toEqual([
      {
        memberId: me.memberId,
        chats: 1,
        from: [jordan.memberId],
        upTo: later.at,
      },
    ]);
  });
});
