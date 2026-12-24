// What the tests of searching a chat and of its links share: the two commands,
// and every way a message can be out of someone's sight, each set up beside
// thirty messages they can see.
import { expect } from "vitest";
import { CHAPTER_START } from "../../../../lib/messages/may.ts";
import type {
  EventOf,
  MessageView,
  Thing,
} from "../../../../lib/messages/contract.ts";
import {
  connect,
  person,
  putMember,
  uuid,
  type Person,
  type Tab,
} from "./service.ts";
import {
  chatOf,
  newChat,
  putChat,
  say,
  seat,
  SECOND,
  tick,
  type Said,
} from "./helpers.ts";
import { deletion, done, editTo } from "./changing.ts";

export const searching = (chatId: string, text: string) =>
  ({ type: "search", requestId: uuid(), chatId, text }) as const;

export const linksOf = (chatId: string, before: string | null = null) =>
  ({
    type: "media",
    requestId: uuid(),
    chatId,
    kind: "links",
    before,
  }) as const;

/** The messages a search finds, newest first. */
export async function search(
  tab: Tab,
  chatId: string,
  text: string,
): Promise<MessageView[]> {
  const command = searching(chatId, text);
  const answer = await tab.ask(command);
  expect(answer, `${tab.who.name} searches for "${text}"`).toMatchObject({
    type: "found",
    requestId: command.requestId,
    chatId,
  });
  return (answer as EventOf<"found">).messages;
}

export const found = async (tab: Tab, chatId: string, text: string) =>
  (await search(tab, chatId, text)).map((message) => message.id);

/** One page of a chat's links, without the request's own id. */
export async function links(
  tab: Tab,
  chatId: string,
  before: string | null = null,
) {
  const command = linksOf(chatId, before);
  const answer = await tab.ask(command);
  expect(answer, `the links ${tab.who.name} is shown`).toMatchObject({
    type: "media",
    requestId: command.requestId,
    chatId,
  });
  const { items, more } = answer as EventOf<"media">;
  return { items, more };
}

/** A link nobody has read a page for. */
export const linkItem = (
  from: Person,
  said: Said,
  address: unknown,
  site: string,
) => ({
  kind: "link",
  messageId: said.id,
  from: from.memberId,
  at: said.at,
  card: {
    kind: "link",
    address,
    site,
    title: "",
    video: false,
    picture: null,
  },
});

/** Says one thing, far enough after the last to stay under a minute's limit. */
export async function spaced(
  tab: Tab,
  chatId: string,
  text: string,
): Promise<Said> {
  tick(2 * SECOND);
  return say(tab, chatId, text);
}

// ---- Ways of being out of someone's sight ----

/** In every message of these chats, seen or not. */
export const COMMON = "zebrawood";
/** Only in what `me` must never be shown. */
export const SECRET_WORD = "quokka";

const hiddenText = (i: number) =>
  `${COMMON} ${SECRET_WORD} ${i} https://${SECRET_WORD}.made-up.org/${i}`;

export type World = {
  me: Person;
  writer: Person;
  tab: Tab;
  chatId: string;
  /** What `me` can see, oldest first: exactly a page of links. */
  seen: Said[];
};

const people = () =>
  [
    person("Made Up Me"),
    person("Made Up Writer"),
    person("Made Up Third"),
  ] as const;

async function sees(tab: Tab, chatId: string, from = 0, count = 30) {
  const said: Said[] = [];
  for (let i = from; i < from + count; i += 1) {
    said.push(
      await spaced(
        tab,
        chatId,
        `${COMMON} ${i} https://seen${i}.made-up.org/page`,
      ),
    );
  }
  return said;
}

/** The links of `seen`, as a first page shows them. */
export const seenLinks = ({ me, seen }: World) =>
  seen
    .map((one, i) =>
      linkItem(
        me,
        one,
        `https://seen${i}.made-up.org/page`,
        `seen${i}.made-up.org`,
      ),
    )
    .reverse();

/**
 * One hidden message older than everything seen and one newer, so either of
 * them would change the first page or say there's more.
 */
async function around(
  chatId: string,
  me: Person,
  writer: Person,
  conceal: (hidden: Said[], w: Tab, mine: Tab) => Promise<void>,
): Promise<World> {
  const w = await connect(writer);
  const tab = await connect(me);
  const first = await spaced(w, chatId, hiddenText(1));
  const seen = await sees(tab, chatId);
  const last = await spaced(w, chatId, hiddenText(2));
  await conceal([first, last], w, tab);
  return { me, writer, tab, chatId, seen };
}

/** The chat's state after these periods of `me`'s. */
const periodsOfMine = (
  chatId: string,
  version: number,
  [me, ...others]: readonly Person[],
  periods: { from: number; until: number | null }[],
) => {
  const inChat = periods.at(-1)!.until === null;
  return putChat(
    chatId,
    chatOf(
      [
        seat(me!, { periods, inChat, leftHow: inChat ? null : "removed" }),
        ...others.map((one) => seat(one)),
      ],
      { version },
    ),
  );
};

export const block = (who: Person, blocked: Person[], version: number) =>
  putMember(who, { version, blocked: blocked.map((one) => one.memberId) });

export const WAYS: { what: string; make: () => Promise<World> }[] = [
  {
    what: "deleted by its writer",
    make: async () => {
      const [me, writer, third] = people();
      const chatId = await newChat([me, writer, third]);
      return around(chatId, me, writer, async (hidden, w) => {
        for (const one of hidden) await done(w, deletion(chatId, one.id));
      });
    },
  },
  {
    what: "removed for everyone",
    make: async () => {
      const [me, writer, third] = people();
      const lets: Thing[] = ["write", "react", "add"];
      const chatId = await newChat([me, writer, third]);
      await putChat(
        chatId,
        chatOf(
          [
            seat(me, { lets }),
            seat(writer, { lets }),
            seat(third, { lets: [...lets, "remove"], isAdmin: true }),
          ],
          { version: 2, kind: "chapter", settings: CHAPTER_START },
        ),
      );
      const remover = await connect(third);
      return around(chatId, me, writer, async (hidden) => {
        for (const one of hidden) {
          await done(remover, {
            type: "remove",
            requestId: uuid(),
            chatId,
            messageId: one.id,
          });
        }
      });
    },
  },
  {
    what: "the earlier wording of an edited message",
    make: async () => {
      const [me, writer, third] = people();
      const chatId = await newChat([me, writer, third]);
      const w = await connect(writer);
      const tab = await connect(me);
      const reworded = async (i: number) => {
        const one = await spaced(w, chatId, hiddenText(i));
        await done(w, editTo(chatId, one.id, "Nothing of note"));
      };
      await reworded(1);
      const seen = await sees(tab, chatId);
      await reworded(2);
      return { me, writer, tab, chatId, seen };
    },
  },
  {
    what: "from before they were added",
    make: async () => {
      const [me, writer, third] = people();
      const chatId = await newChat([writer, third]);
      const w = await connect(writer);
      await spaced(w, chatId, hiddenText(1));
      await spaced(w, chatId, hiddenText(2));
      tick();
      await putMember(me);
      await periodsOfMine(
        chatId,
        2,
        [me, writer, third],
        [{ from: Date.now(), until: null }],
      );
      const tab = await connect(me);
      return { me, writer, tab, chatId, seen: await sees(tab, chatId) };
    },
  },
  {
    what: "said while they were out",
    make: async () => {
      const all = people();
      const [me, writer] = all;
      const chatId = await newChat([...all]);
      const w = await connect(writer);
      const tab = await connect(me);
      const seen = await sees(tab, chatId, 0, 15);
      tick();
      const left = { from: 1_000, until: Date.now() };
      await periodsOfMine(chatId, 2, all, [left]);
      await spaced(w, chatId, hiddenText(1));
      await spaced(w, chatId, hiddenText(2));
      tick();
      await periodsOfMine(chatId, 3, all, [
        left,
        { from: Date.now(), until: null },
      ]);
      seen.push(...(await sees(tab, chatId, 15, 15)));
      return { me, writer, tab, chatId, seen };
    },
  },
  {
    what: "sent after they left",
    make: async () => {
      const all = people();
      const [me, writer] = all;
      const chatId = await newChat([...all]);
      const w = await connect(writer);
      const tab = await connect(me);
      const seen = await sees(tab, chatId);
      tick();
      await periodsOfMine(chatId, 2, all, [{ from: 1_000, until: Date.now() }]);
      await spaced(w, chatId, hiddenText(1));
      return { me, writer, tab, chatId, seen };
    },
  },
  {
    what: "cleared by their deleting the chat",
    make: async () => {
      const [me, writer, third] = people();
      const chatId = await newChat([me, writer, third]);
      const w = await connect(writer);
      const tab = await connect(me);
      await spaced(w, chatId, hiddenText(1));
      await spaced(w, chatId, hiddenText(2));
      tick();
      await done(tab, { type: "delete-chat", requestId: uuid(), chatId });
      return { me, writer, tab, chatId, seen: await sees(tab, chatId) };
    },
  },
  {
    what: "from someone they blocked, in a group",
    make: async () => {
      const [me, writer, third] = people();
      const chatId = await newChat([me, writer, third]);
      return around(chatId, me, writer, async () => {
        await block(me, [writer], 2);
      });
    },
  },
  {
    what: "from someone they blocked, one to one",
    make: async () => {
      const [me, writer] = people();
      const chatId = await newChat([me, writer], {
        kind: "direct",
        name: null,
      });
      return around(chatId, me, writer, async () => {
        await block(me, [writer], 2);
      });
    },
  },
  {
    what: "in another chat",
    make: async () => {
      const [me, writer, third] = people();
      const chatId = await newChat([me, writer, third]);
      const other = await newChat([me, writer], { name: "Made Up Other" });
      const w = await connect(writer);
      const tab = await connect(me);
      await spaced(w, other, hiddenText(1));
      const seen = await sees(tab, chatId);
      await spaced(w, other, hiddenText(2));
      return { me, writer, tab, chatId, seen };
    },
  },
];
