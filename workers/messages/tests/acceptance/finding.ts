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
import { DAY, file, photo, sending, upload, type Upload } from "./uploading.ts";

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

export type World<T = Said> = {
  me: Person;
  writer: Person;
  tab: Tab;
  chatId: string;
  /** What `me` can see, oldest first: exactly a page of what's listed. */
  seen: T[];
};

/** What the chats of these ways are filled with. */
export type Kit<T> = {
  /** Sends what `me` can see: the ones numbered from `from`. */
  sees: (
    tab: Tab,
    chatId: string,
    from?: number,
    count?: number,
  ) => Promise<T[]>;
  /** Sends one message `me` must never be shown. */
  hides: (tab: Tab, chatId: string, i: number) => Promise<{ id: string }>;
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

/** Messages of words, each of the seen ones with a link. */
const WORDS: Kit<Said> = {
  sees,
  hides: (tab, chatId, i) => spaced(tab, chatId, hiddenText(i)),
};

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
async function around<T>(
  kit: Kit<T>,
  chatId: string,
  me: Person,
  writer: Person,
  conceal: (hidden: { id: string }[], w: Tab) => Promise<void>,
): Promise<World<T>> {
  const w = await connect(writer);
  const tab = await connect(me);
  const first = await kit.hides(w, chatId, 1);
  const seen = await kit.sees(tab, chatId);
  const last = await kit.hides(w, chatId, 2);
  await conceal([first, last], w);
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

type Way = {
  what: string;
  make: <T>(kit: Kit<T>) => Promise<World<T>>;
};

/** The ways any message can be out of sight, whatever it holds. */
const ANY_MESSAGE: Way[] = [
  {
    what: "deleted by its writer",
    make: async (kit) => {
      const [me, writer, third] = people();
      const chatId = await newChat([me, writer, third]);
      return around(kit, chatId, me, writer, async (hidden, w) => {
        for (const one of hidden) await done(w, deletion(chatId, one.id));
      });
    },
  },
  {
    what: "removed for everyone",
    make: async (kit) => {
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
      return around(kit, chatId, me, writer, async (hidden) => {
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
    what: "from before they were added",
    make: async (kit) => {
      const [me, writer, third] = people();
      const chatId = await newChat([writer, third]);
      const w = await connect(writer);
      await kit.hides(w, chatId, 1);
      await kit.hides(w, chatId, 2);
      tick();
      await putMember(me);
      await periodsOfMine(
        chatId,
        2,
        [me, writer, third],
        [{ from: Date.now(), until: null }],
      );
      const tab = await connect(me);
      return { me, writer, tab, chatId, seen: await kit.sees(tab, chatId) };
    },
  },
  {
    what: "said while they were out",
    make: async (kit) => {
      const all = people();
      const [me, writer] = all;
      const chatId = await newChat([...all]);
      const w = await connect(writer);
      const tab = await connect(me);
      const seen = await kit.sees(tab, chatId, 0, 15);
      tick();
      const left = { from: 1_000, until: Date.now() };
      await periodsOfMine(chatId, 2, all, [left]);
      await kit.hides(w, chatId, 1);
      await kit.hides(w, chatId, 2);
      tick();
      await periodsOfMine(chatId, 3, all, [
        left,
        { from: Date.now(), until: null },
      ]);
      seen.push(...(await kit.sees(tab, chatId, 15, 15)));
      return { me, writer, tab, chatId, seen };
    },
  },
  {
    what: "sent after they left",
    make: async (kit) => {
      const all = people();
      const [me, writer] = all;
      const chatId = await newChat([...all]);
      const w = await connect(writer);
      const tab = await connect(me);
      const seen = await kit.sees(tab, chatId);
      tick();
      await periodsOfMine(chatId, 2, all, [{ from: 1_000, until: Date.now() }]);
      await kit.hides(w, chatId, 1);
      return { me, writer, tab, chatId, seen };
    },
  },
  {
    what: "cleared by their deleting the chat",
    make: async (kit) => {
      const [me, writer, third] = people();
      const chatId = await newChat([me, writer, third]);
      const w = await connect(writer);
      const tab = await connect(me);
      await kit.hides(w, chatId, 1);
      await kit.hides(w, chatId, 2);
      tick();
      await done(tab, { type: "delete-chat", requestId: uuid(), chatId });
      return { me, writer, tab, chatId, seen: await kit.sees(tab, chatId) };
    },
  },
  {
    what: "from someone they blocked, in a group",
    make: async (kit) => {
      const [me, writer, third] = people();
      const chatId = await newChat([me, writer, third]);
      return around(kit, chatId, me, writer, async () => {
        await block(me, [writer], 2);
      });
    },
  },
  {
    what: "from someone they blocked, one to one",
    make: async (kit) => {
      const [me, writer] = people();
      const chatId = await newChat([me, writer], {
        kind: "direct",
        name: null,
      });
      return around(kit, chatId, me, writer, async () => {
        await block(me, [writer], 2);
      });
    },
  },
  {
    what: "in another chat",
    make: async (kit) => {
      const [me, writer, third] = people();
      const chatId = await newChat([me, writer, third]);
      const other = await newChat([me, writer], { name: "Made Up Other" });
      const w = await connect(writer);
      const tab = await connect(me);
      await kit.hides(w, other, 1);
      const seen = await kit.sees(tab, chatId);
      await kit.hides(w, other, 2);
      return { me, writer, tab, chatId, seen };
    },
  },
];

const REWORDED = {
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
};

export const WAYS: { what: string; make: () => Promise<World> }[] = [
  ...ANY_MESSAGE.map(({ what, make }) => ({ what, make: () => make(WORDS) })),
  REWORDED,
];

// ---- The same ways, for photos and files ----

/** Messages one upload made, with the names of what's in it. */
export type Shared = { id: string; at: number; names: string[] };

/** Uploads these and sends them in one message. */
export async function shareFiles(
  tab: Tab,
  chatId: string,
  uploads: Upload[],
  words = "",
): Promise<Shared> {
  await upload(tab, chatId, uploads);
  tick();
  const command = sending(
    chatId,
    uploads.map((one) => one.id),
    words,
  );
  const answer = await tab.ask(command);
  expect(answer, "send").toMatchObject({ type: "sent" });
  return {
    id: command.messageId,
    at: (answer as EventOf<"sent">).at,
    names: uploads.map((one) => one.asked.name),
  };
}

export function namedPhoto(name: string): Upload {
  const one = photo();
  return { ...one, asked: { ...one.asked, name } };
}

export type Sharing = { photos: Shared[]; files: Shared[] };

/**
 * `count` photos and as many other files, ten to a message. A member can send
 * 30 files a day, so each lot gets a day of its own.
 */
const FILES: Kit<Sharing> = {
  async sees(tab, chatId, from = 0, count = 30) {
    const lot = async (make: (i: number) => Upload) => {
      tick(DAY);
      const sent: Shared[] = [];
      for (let at = 0; at < count; at += 10) {
        const uploads = Array.from(
          { length: Math.min(10, count - at) },
          (_, i) => make(from + at + i),
        );
        sent.push(await shareFiles(tab, chatId, uploads));
      }
      return sent;
    };
    const photos = await lot((i) => namedPhoto(`${COMMON} ${i}.jpg`));
    const files = await lot((i) => file(`${COMMON} ${i}.pdf`));
    return [{ photos, files }];
  },
  hides: (tab, chatId, i) =>
    shareFiles(tab, chatId, [
      namedPhoto(`${COMMON} ${SECRET_WORD} ${i}.jpg`),
      file(`${COMMON} ${SECRET_WORD} ${i}.pdf`),
    ]),
};

export const FILE_WAYS = ANY_MESSAGE.map(({ what, make }) => ({
  what,
  make: () => make(FILES),
}));

/** One page of a chat's photos or files. */
export async function filesOf(
  tab: Tab,
  chatId: string,
  kind: "photos" | "files",
  before: string | null = null,
) {
  const command = {
    type: "media",
    requestId: uuid(),
    chatId,
    kind,
    before,
  } as const;
  const answer = await tab.ask(command);
  expect(answer, `the ${kind} ${tab.who.name} is shown`).toMatchObject({
    type: "media",
    requestId: command.requestId,
    chatId,
  });
  const { items, more } = answer as EventOf<"media">;
  return {
    items: items.map((item) => {
      if (item.kind !== "file") throw new Error(`A link among the ${kind}.`);
      return item;
    }),
    more,
  };
}
