// Mentions: which ones the service keeps, what each person is told, and the
// push a mention makes. Only the service decides, so the commands go straight to
// it, including ones a screen would never send. HQ is faked at `fetch`.
import { runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callPath,
  type MemberState,
} from "../../../../lib/messages/contract.ts";
import {
  chapter,
  connect,
  inObject,
  person,
  putMember,
  putSettings,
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
  HOUR,
  list,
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
import { deletion, done, editTo, shownIn } from "./changing.ts";

const APP = "https://hq.made-up.test";

type Device = MemberState["devices"][number];
type Push = { devices: Device[]; title: string; body: string; chatId: string };
type Mention = { memberId: string; start: number; length: number };

let pushes: Push[] = [];

beforeEach(async () => {
  await begin();
  startClock();
  pushes = [];
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input as RequestInfo, init);
    if (request.url !== `${APP}/api/messages/push`) return real(input, init);
    pushes.push(...((await request.json()) as { pushes: Push[] }).pushes);
    return Response.json({ gone: [] });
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
const pushed = (phone: Device, over: Partial<MemberState> = {}) => ({
  push: true,
  devices: [phone],
  ...over,
});

/** Moves the clock here and runs whatever alarm has come due by then. */
async function run(time: number) {
  vi.setSystemTime(time);
  for (let i = 0; i < 10; i += 1) {
    const due = await inObject((state) => state.storage.getAlarm());
    if (due === null || due > time) return;
    await runDurableObjectAlarm(chapter());
  }
}

/** What has been pushed to one phone, oldest first. */
const toldTo = (phone: Device) =>
  pushes
    .filter((p) => p.devices.some((d) => d.endpoint === phone.endpoint))
    .map((p) => p.body);

/** A tab that's out of sight, which a push is still for. */
async function away(who: Person, visible = false): Promise<Tab> {
  const tab = await connectWith(who, await tokenFor(who));
  const answer = await tab.ask({
    type: "visible",
    requestId: uuid(),
    visible,
    messages: visible,
  });
  expect(answer).toMatchObject({ type: "done" });
  return tab;
}

/** Where "@" and this person's name are in the words. */
const at = (text: string, who: Person): Mention => ({
  memberId: who.memberId,
  start: text.indexOf(`@${who.name}`),
  length: who.name.length + 1,
});

async function tell(
  tab: Tab,
  chatId: string,
  text: string,
  mentions: Mention[],
  over: { silent?: boolean } = {},
) {
  tick();
  const command = { ...sendCommand(chatId, text), mentions, ...over };
  const answer = await tab.ask(command);
  expect(answer, text).toMatchObject({ type: "sent" });
  return { id: command.messageId, at: (answer as { at: number }).at };
}

async function edit(
  tab: Tab,
  chatId: string,
  messageId: string,
  text: string,
  mentions: Mention[],
) {
  tick();
  const command = { ...editTo(chatId, messageId, text), mentions };
  expect(await tab.ask(command), text).toEqual({
    type: "done",
    requestId: command.requestId,
  });
}

async function mentionsIn(tab: Tab, chatId: string, id: string) {
  const { mentions } = await shownIn(tab, chatId, id);
  return [...mentions].sort((a, b) => a.start - b.start);
}

async function yours(tab: Tab, chatId: string) {
  const found = (await list(tab)).chats.find((c) => c.chatId === chatId);
  expect(found, `the chat on ${tab.who.name}'s list`).toBeDefined();
  return found!.you;
}

const nobody = { mentionedBy: null, mentionedIn: null };

/** Words that aren't exactly `who`'s name, and where a mention of them would be. */
function wrongWords(who: Person, other: Person) {
  const place = (text: string, words: string) => ({
    start: text.indexOf(words),
    length: words.length,
  });
  const first = `@${who.name.split(" ")[0]}`;
  const cases: [string, string, string][] = [
    ["another member's name", `Ask @${other.name}`, `@${other.name}`],
    ["other words", "Ask @everyone here", "@everyone"],
    ["part of the name written", `Ask ${first}`, first],
    ["part of the name marked", `Ask @${who.name}`, first],
  ];
  return cases.map(
    ([what, text, words]) => [what, text, place(text, words)] as const,
  );
}

describe("A mention", () => {
  it("Confirm only one of someone in the group, at an @, inside the text and apart from the others is kept, by send and by edit", async () => {
    const [ana, ben, cam, gone, outsider] = [
      person("Ana Ruiz"),
      person("Ben Ito"),
      person("Cam Diaz"),
      person("Gia Left"),
      person("Omar Outside"),
    ];
    await putMember(outsider);
    const chatId = await newChat([ana, ben, cam, gone]);
    tick();
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(ben),
          seat(cam),
          seat(gone, {
            inChat: false,
            leftHow: "left",
            periods: [{ from: 1_000, until: Date.now() }],
          }),
        ],
        { version: 2 },
      ),
    );
    const a = await connect(ana);
    const c = await connect(cam);
    const text = `@${ben.name} @${cam.name} @${gone.name} @${outsider.name}`;
    const good = at(text, ben);
    const bad: [string, Mention][] = [
      ["someone who left", at(text, gone)],
      ["an outsider", at(text, outsider)],
      [
        "a place that isn't an @",
        { ...at(text, cam), start: at(text, cam).start + 1 },
      ],
      // Long enough to run past the edited words too, which add to these.
      [
        "one running past the text",
        { ...at(text, cam), length: text.length + 100 },
      ],
      ["one starting past the text", { ...at(text, cam), start: text.length }],
    ];
    const plain = await say(a, chatId, "Draft");

    for (const [what, one] of bad) {
      const sent = await tell(a, chatId, text, [good, one]);
      expect((await shownIn(c, chatId, sent.id)).text, what).toBe(text);
      expect(await mentionsIn(c, chatId, sent.id), `send, ${what}`).toEqual([
        good,
      ]);
      await edit(a, chatId, plain.id, `${text} (${what})`, [good, one]);
      expect(await mentionsIn(c, chatId, plain.id), `edit, ${what}`).toEqual([
        good,
      ]);
    }
    expect(await yours(c, chatId)).toMatchObject(nobody);

    const over = [{ ...good, length: text.length }, at(text, cam)];
    const sent = await tell(a, chatId, text, over);
    expect(
      (await mentionsIn(c, chatId, sent.id)).length,
      "two that overlap, sent",
    ).toBeLessThan(2);
    await edit(a, chatId, plain.id, `${text}!`, over);
    expect(
      (await mentionsIn(c, chatId, plain.id)).length,
      "two that overlap, edited",
    ).toBeLessThan(2);
  });

  it("Confirm a one-to-one keeps none, by send or by edit, and nobody is told", async () => {
    const [ana, ben] = [person("Ana Ruiz"), person("Ben Ito")];
    const chatId = await newChat([ana, ben], { kind: "direct", name: null });
    const a = await connect(ana);
    const b = await connect(ben);
    const text = `Hi @${ben.name}`;

    const sent = await tell(a, chatId, text, [at(text, ben)]);
    expect(await mentionsIn(b, chatId, sent.id)).toEqual([]);
    await edit(a, chatId, sent.id, `${text}!`, [at(text, ben)]);
    expect(await mentionsIn(b, chatId, sent.id)).toEqual([]);
    expect(await yours(b, chatId)).toMatchObject(nobody);
  });

  it("Confirm of more than 10 the first 10 in the text are kept and the rest stay plain, by send and by edit", async () => {
    await settings();
    const ana = person("Ana Ruiz");
    const others = Array.from({ length: 11 }, (_, i) =>
      person(`Made Up ${String.fromCharCode(65 + i)}`),
    );
    const last = others[10]!;
    const phone = device();
    const chatId = await newChat(
      [ana, ...others],
      {},
      {
        [last.memberId]: pushed(phone),
      },
    );
    const a = await connect(ana);
    const eleventh = await away(last);
    const text = others.map((one) => `@${one.name}`).join(" ");
    const all = others.map((one) => at(text, one));
    const backwards = [...all].reverse();

    const sent = await tell(a, chatId, text, backwards);
    expect((await shownIn(a, chatId, sent.id)).text).toBe(text);
    expect(await mentionsIn(a, chatId, sent.id)).toEqual(all.slice(0, 10));
    expect(await yours(eleventh, chatId)).toMatchObject(nobody);
    await run(sent.at + 10 * SECOND);
    await until(() => toldTo(phone).length === 1, "the 11th's push");
    expect(toldTo(phone)).toEqual(["New messages in Made Up Group."]);

    const later = await say(a, chatId, "Draft");
    await edit(a, chatId, later.id, text, backwards);
    expect(await mentionsIn(a, chatId, later.id)).toEqual(all.slice(0, 10));
  });

  it("Confirm the list is told who first mentioned you in what's unread and where, until it's read, deleted or removed", async () => {
    const [ana, hannah, me] = [
      person("Ana Ruiz"),
      person("Hannah Park"),
      person("Maya Chen"),
    ];
    const chatId = await newChat([ana, hannah, me]);
    const a = await connect(ana);
    const h = await connect(hannah);
    const mine = await connect(me);
    const text = `Ask @${me.name}`;

    await say(a, chatId, "Nobody named");
    expect(await yours(mine, chatId)).toMatchObject(nobody);
    const first = await tell(h, chatId, text, [at(text, me)]);
    const second = await tell(a, chatId, text, [at(text, me)]);
    expect(await yours(mine, chatId)).toMatchObject({
      mentionedBy: hannah.memberId,
      mentionedIn: first.id,
    });

    await done(h, deletion(chatId, first.id));
    expect(await yours(mine, chatId)).toMatchObject({
      mentionedBy: ana.memberId,
      mentionedIn: second.id,
    });
    const removed = await signed("POST", callPath("remove-reported", chatId), {
      reportId: uuid(),
      messageId: second.id,
    });
    expect(await removed.json()).toEqual({ removed: true });
    expect(await yours(mine, chatId)).toMatchObject(nobody);

    const third = await tell(h, chatId, text, [at(text, me)]);
    expect(await yours(mine, chatId)).toMatchObject({ mentionedIn: third.id });
    await read(mine, chatId, third.id);
    expect(await yours(mine, chatId)).toMatchObject(nobody);
  });

  it("Confirm someone who blocked the writer isn't told on the list or by a push", async () => {
    await settings();
    const [ana, me] = [person("Ana Ruiz"), person("Maya Chen")];
    const phone = device();
    const chatId = await newChat(
      [ana, me],
      {},
      {
        [me.memberId]: pushed(phone, { blocked: [ana.memberId] }),
      },
    );
    const mine = await away(me);
    const text = `Ask @${me.name}`;
    const sent = await tell(await connect(ana), chatId, text, [at(text, me)]);

    await run(sent.at + HOUR);
    expect(toldTo(phone)).toEqual([]);
    expect(await yours(mine, chatId)).toMatchObject(nobody);
  });

  it("Confirm it keeps its place and words when the person leaves or changes their name, and someone who's out sees it as it was when they went", async () => {
    const [ana, ben, cam] = [
      person("Ana Ruiz"),
      person("Ben Ito"),
      person("Cam Diaz"),
    ];
    const chatId = await newChat([ana, ben, cam]);
    const a = await connect(ana);
    const b = await connect(ben);
    const c = await connect(cam);
    const text = `Ask @${ben.name}`;
    const sent = await tell(a, chatId, text, [at(text, ben)]);
    tick();
    const without = (version: number, name: string) =>
      chatOf(
        [
          seat(ana),
          seat(ben, { name }),
          seat(cam, {
            inChat: false,
            leftHow: "removed",
            periods: [{ from: 1_000, until: Date.now() }],
          }),
        ],
        { version },
      );
    await putChat(chatId, without(2, ben.name));

    const changed = `Please do ask @${ben.name}`;
    await edit(a, chatId, sent.id, changed, [at(changed, ben)]);
    expect((await shownIn(b, chatId, sent.id)).text).toBe(changed);
    expect(await mentionsIn(b, chatId, sent.id)).toEqual([at(changed, ben)]);
    expect((await shownIn(c, chatId, sent.id)).text).toBe(text);
    expect(await mentionsIn(c, chatId, sent.id)).toEqual([at(text, ben)]);

    await putChat(chatId, without(3, "Benjamin Ito-Reyes"));
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(ben, {
            name: "Benjamin Ito-Reyes",
            inChat: false,
            leftHow: "left",
            periods: [{ from: 1_000, until: Date.now() + SECOND }],
          }),
        ],
        { version: 4 },
      ),
    );
    expect((await shownIn(a, chatId, sent.id)).text).toBe(changed);
    expect(await mentionsIn(a, chatId, sent.id)).toEqual([at(changed, ben)]);
  });

  it("Confirm one whose words aren't exactly that person's name isn't kept by a send, stays plain text and tells nobody", async () => {
    const [ana, ben, cam] = [
      person("Ana Ruiz"),
      person("Ben Ito"),
      person("Cam Diaz"),
    ];
    const chatId = await newChat([ana, ben, cam]);
    const a = await connect(ana);
    const b = await connect(ben);

    for (const [what, text, words] of wrongWords(ben, cam)) {
      const one = { memberId: ben.memberId, ...words };
      const sent = await tell(a, chatId, text, [one]);
      expect((await shownIn(b, chatId, sent.id)).text, what).toBe(text);
      expect(await mentionsIn(b, chatId, sent.id), what).toEqual([]);
      expect(await yours(b, chatId), what).toMatchObject(nobody);
    }

    const text = `Ask @${ben.name}`;
    const sent = await tell(a, chatId, text, [at(text, ben)]);
    expect(await mentionsIn(b, chatId, sent.id)).toEqual([at(text, ben)]);
    expect(await yours(b, chatId)).toMatchObject({
      mentionedBy: ana.memberId,
      mentionedIn: sent.id,
    });
  });

  it("Confirm an edit keeps only someone's name as it is now, or the words their mention in that message already has", async () => {
    const [ana, ben, cam] = [
      person("Ana Ruiz"),
      person("Ben Ito"),
      person("Cam Diaz"),
    ];
    const chatId = await newChat([ana, ben, cam]);
    const a = await connect(ana);
    const plain = await say(a, chatId, "Draft");

    for (const [what, text, words] of wrongWords(ben, cam)) {
      const one = { memberId: ben.memberId, ...words };
      await edit(a, chatId, plain.id, text, [one]);
      expect((await shownIn(a, chatId, plain.id)).text, what).toBe(text);
      expect(await mentionsIn(a, chatId, plain.id), what).toEqual([]);
    }

    const text = `Ask @${ben.name}`;
    const sent = await tell(a, chatId, text, [at(text, ben)]);
    const renamed = { ...ben, name: "Benjamin Reyes" };
    tick();
    await putMember(renamed, { version: 2 });

    const kept = `Please ask @${ben.name}`;
    await edit(a, chatId, sent.id, kept, [at(kept, ben)]);
    expect(await mentionsIn(a, chatId, sent.id)).toEqual([at(kept, ben)]);

    const theirs = `${kept} today`;
    await edit(a, chatId, sent.id, theirs, [
      { ...at(theirs, ben), memberId: cam.memberId },
    ]);
    expect(
      await mentionsIn(a, chatId, sent.id),
      "his old words for another member",
    ).toEqual([]);

    const old = `Now ask @${ben.name}`;
    await edit(a, chatId, plain.id, old, [at(old, ben)]);
    expect(
      await mentionsIn(a, chatId, plain.id),
      "his old name where he wasn't mentioned",
    ).toEqual([]);

    const now = `Now ask @${renamed.name}`;
    await edit(a, chatId, plain.id, now, [at(now, renamed)]);
    expect(await mentionsIn(a, chatId, plain.id)).toEqual([at(now, renamed)]);
  });
});

describe("A mention's push", () => {
  it("Confirm it comes 10 seconds after the message whatever the waits, says who and where, and is the only push for that message", async () => {
    await settings();
    const [hannah, jordan] = [person("Hannah Park"), person("Jordan Lee")];
    const rest = Array.from({ length: 148 }, () => person());
    const [theirs, other] = [device(), device()];
    const states = {
      [jordan.memberId]: pushed(theirs),
      [rest[0]!.memberId]: pushed(other),
    };
    const big = await newChat(
      [hannah, jordan, ...rest],
      { name: "Spring formal" },
      states,
    );
    const unnamed = await newChat(
      [hannah, jordan, rest[0]!],
      { name: null },
      states,
    );
    const h = await connect(hannah);
    const ordinary = "New messages in Spring formal.";
    const mentioned = "Hannah Park mentioned you in Spring formal.";

    const first = await say(h, big, "Hello all");
    await run(first.at + 10 * SECOND);
    await until(
      () => toldTo(theirs).length + toldTo(other).length === 2,
      "the ordinary pushes",
    );

    const text = `Zebra, @${jordan.name}`;
    const sent = await tell(h, big, text, [at(text, jordan)]);
    await run(sent.at + 9 * SECOND);
    expect(toldTo(theirs)).toEqual([ordinary]);
    await run(sent.at + 10 * SECOND);
    await until(() => toldTo(theirs).length === 2, "the mention's push");
    expect(toldTo(theirs)).toEqual([ordinary, mentioned]);
    expect(toldTo(other)).toEqual([ordinary]);

    await run(sent.at + HOUR);
    await until(() => toldTo(other).length === 2, "the others' held push");
    expect(toldTo(other)).toEqual([ordinary, ordinary]);
    expect(toldTo(theirs)).toEqual([ordinary, mentioned]);

    const again = await tell(h, unnamed, text, [at(text, jordan)]);
    await run(again.at + 10 * SECOND);
    await until(() => toldTo(theirs).length === 3, "in a group with no name");
    expect(toldTo(theirs)[2]).toBe(
      "Hannah Park mentioned you in a group chat.",
    );
    expect(toldTo(other)[2]).toBe("New messages in a group chat.");
    expect(JSON.stringify(pushes)).not.toContain("Zebra");
  });

  it("Confirm a mute lets it through unless that was turned off, and nothing is pushed with a tab on screen or for a silent message", async () => {
    await settings();
    const hannah = person("Hannah Park");
    const [muted, off, looking] = [
      person("Jordan Lee"),
      person("Ben Ito"),
      person("Cam Diaz"),
    ];
    const phones = [device(), device(), device()] as const;
    const chatId = await newChat(
      [hannah, muted, off, looking],
      { name: "Spring formal" },
      {
        [muted.memberId]: pushed(phones[0]),
        [off.memberId]: pushed(phones[1]),
        [looking.memberId]: pushed(phones[2]),
      },
    );
    for (const [who, mentions] of [
      [muted, true],
      [off, false],
    ] as const) {
      const answer = await (
        await away(who)
      ).ask({
        type: "mute",
        requestId: uuid(),
        chatId,
        until: "for-good",
        mentions,
      });
      expect(answer).toMatchObject({ type: "done" });
    }
    await away(looking, true);
    const h = await connect(hannah);
    const text = [muted, off, looking].map((one) => `@${one.name}`).join(" ");
    const all = [muted, off, looking].map((one) => at(text, one));

    const sent = await tell(h, chatId, text, all);
    await run(sent.at + 10 * SECOND);
    await until(() => toldTo(phones[0]).length === 1, "the muted one's push");
    const quiet = await tell(h, chatId, text, all, { silent: true });
    await run(quiet.at + 4 * HOUR);

    expect(toldTo(phones[0])).toEqual([
      "Hannah Park mentioned you in Spring formal.",
    ]);
    expect(toldTo(phones[1])).toEqual([]);
    expect(toldTo(phones[2])).toEqual([]);
  });

  it("Confirm an edit within the 10 seconds tells only those it keeps, and one that adds a mention marks it and tells nobody", async () => {
    await settings();
    const hannah = person("Hannah Park");
    const [kept, dropped, unmuted, added] = [
      person("Jordan Lee"),
      person("Ben Ito"),
      person("Cam Diaz"),
      person("Maya Chen"),
    ];
    const phones = [device(), device(), device(), device()] as const;
    const people = [kept, dropped, unmuted, added];
    const chatId = await newChat(
      [hannah, ...people],
      { name: "Spring formal" },
      Object.fromEntries(
        people.map((one, i) => [one.memberId, pushed(phones[i]!)]),
      ),
    );
    // Muted, so that only a mention could push to them.
    for (const who of [kept, dropped, added]) {
      const answer = await (
        await away(who)
      ).ask({
        type: "mute",
        requestId: uuid(),
        chatId,
        until: "for-good",
        mentions: true,
      });
      expect(answer).toMatchObject({ type: "done" });
    }
    const h = await connect(hannah);
    const before = [kept, dropped, unmuted]
      .map((one) => `@${one.name}`)
      .join(" ");
    const sent = await tell(
      h,
      chatId,
      before,
      [kept, dropped, unmuted].map((one) => at(before, one)),
    );
    const after = `Now @${kept.name} and @${added.name}`;
    const now = [at(after, kept), at(after, added)];
    await edit(h, chatId, sent.id, after, now);

    await run(sent.at + 10 * SECOND);
    await until(
      () => toldTo(phones[0]).length + toldTo(phones[2]).length === 2,
      "the pushes",
    );
    await run(sent.at + 4 * HOUR);
    expect(toldTo(phones[0])).toEqual([
      "Hannah Park mentioned you in Spring formal.",
    ]);
    expect(toldTo(phones[1])).toEqual([]);
    expect(toldTo(phones[2])).toEqual(["New messages in Spring formal."]);
    expect(toldTo(phones[3])).toEqual([]);

    const theirs = await connect(added);
    expect(await mentionsIn(theirs, chatId, sent.id)).toEqual(now);
    expect(await yours(theirs, chatId)).toMatchObject(nobody);
  });
});
