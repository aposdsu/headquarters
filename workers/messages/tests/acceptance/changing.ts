// What the tests of reactions, edits and deletions share: the three commands,
// what a tab has been told a message is now, and the states from HQ that take
// away what someone may do.
import { expect } from "vitest";
import { CHAPTER_START } from "../../../../lib/messages/may.ts";
import type {
  ChatState,
  Command,
  MessagesEvent,
  MessageView,
  Refusal,
  Thing,
} from "../../../../lib/messages/contract.ts";
import { putMember, uuid, type Person, type Tab } from "./service.ts";
import { chatOf, openChat, putChat, seat, tick } from "./helpers.ts";

// ---- The commands ----

export const reactWith = (
  chatId: string,
  messageId: string,
  emoji: string | null,
) =>
  ({
    type: "react",
    requestId: uuid(),
    chatId,
    messageId,
    emoji,
  }) satisfies Command;

export const editTo = (chatId: string, messageId: string, text: string) =>
  ({
    type: "edit",
    requestId: uuid(),
    chatId,
    messageId,
    text,
  }) satisfies Command;

export const deletion = (chatId: string, messageId: string) =>
  ({
    type: "delete",
    requestId: uuid(),
    chatId,
    messageId,
  }) satisfies Command;

type Change = ReturnType<typeof reactWith | typeof editTo | typeof deletion>;

/** Sends one, and expects it to be done. */
export async function done(tab: Tab, command: Change): Promise<void> {
  expect(
    await tab.ask(command),
    `the answer to "${command.type}" from ${tab.who.name}`,
  ).toEqual({ type: "done", requestId: command.requestId });
}

/** Sends one, and expects it to be refused for this reason. */
export async function refused(
  tab: Tab,
  command: Change,
  why: Refusal,
  what: string = command.type,
): Promise<void> {
  expect(await tab.ask(command), `${what}: ${command.type}`).toEqual({
    type: "refused",
    requestId: command.requestId,
    why,
  });
}

// ---- What a tab was told ----

/** Waits until everything sent to these tabs before now has arrived. */
export async function settled(...tabs: Tab[]): Promise<void> {
  for (const tab of tabs) await tab.caughtUp();
}

/** Each version of a message a tab has been sent as changed, oldest first. */
export const changesOf = (tab: Tab, messageId: string): MessageView[] =>
  tab.events.flatMap((event) =>
    event.type === "changed"
      ? event.messages.filter((message) => message.id === messageId)
      : [],
  );

/** The newest of them, which there has to be. */
export function latest(tab: Tab, messageId: string): MessageView {
  const last = changesOf(tab, messageId).at(-1);
  expect(last, `a change sent to ${tab.who.name}`).toBeDefined();
  return last!;
}

/** Every message sent as changed to these tabs, whichever it is. */
export const allChanges = (...tabs: Tab[]): MessageView[] =>
  tabs.flatMap((tab) =>
    tab.events.flatMap((event: MessagesEvent) =>
      event.type === "changed" ? event.messages : [],
    ),
  );

/** A message as opening its chat shows it now. */
export async function shownIn(
  tab: Tab,
  chatId: string,
  messageId: string,
): Promise<MessageView> {
  const opened = await openChat(tab, chatId);
  const found = opened.items.find((item) => item.id === messageId);
  expect(found, `the message, opened by ${tab.who.name}`).toBeDefined();
  return found as MessageView;
}

/** A message's reactions, with the names under each in a fixed order. */
export const reactionsOf = (message: MessageView) =>
  message.reactions.map(({ emoji, memberIds }) => ({
    emoji,
    memberIds: [...memberIds].sort(),
  }));

export const by = (emoji: string, ...people: Person[]) => ({
  emoji,
  memberIds: people.map((one) => one.memberId).sort(),
});

// ---- Taking away what someone may do ----

/** A state where `me` may not do what's asked of them, and the reason given. */
export type Barred = {
  what: string;
  why: Refusal;
  /** Makes it so, for a chat `newBarrable` made. */
  bar: (chatId: string, me: Person, others: Person[]) => Promise<void>;
};

const after = (
  what: string,
  why: Refusal,
  over: () => Partial<ChatState>,
): Barred => ({
  what,
  why,
  bar: async (chatId, me, others) => {
    await putChat(
      chatId,
      chatOf(
        [me, ...others].map((one) => seat(one)),
        { version: 2, ...over() },
      ),
    );
  },
});

const out = (leftHow: "left" | "removed"): Barred => ({
  what: leftHow === "left" ? "after leaving" : "after being removed",
  why: "not-allowed",
  bar: async (chatId, me, others) => {
    // What was said before this is still theirs to read.
    tick();
    await putChat(
      chatId,
      chatOf(
        [
          seat(me, {
            inChat: false,
            leftHow,
            periods: [{ from: 1_000, until: Date.now() }],
          }),
          ...others.map((one) => seat(one)),
        ],
        { version: 2 },
      ),
    );
  },
});

/**
 * Every way of not being able to write or react in a chat you can still read.
 * A chapter chat's settings are given as the one thing they no longer let them
 * do.
 */
export const barred = (thing: Extract<Thing, "write" | "react">): Barred[] => [
  {
    what: "with their sending turned off",
    why: "sending-off",
    bar: async (_chatId, me) => {
      await putMember(me, { version: 2, maySend: false });
    },
  },
  after("in a chat that can only be read", "read-only", () => ({
    readOnly: { until: Date.now() + 86_400_000, why: "deleted" },
  })),
  after("in a one-to-one that takes no messages", "cant-get-messages", () => ({
    kind: "direct",
    name: null,
    takesMessages: false,
  })),
  {
    what: `in a chapter chat that doesn't let them ${thing}`,
    why: "not-allowed",
    bar: async (chatId, me, others) => {
      const all: Thing[] = ["write", "react", "add"];
      await putChat(
        chatId,
        chatOf(
          [
            seat(me, { lets: all.filter((one) => one !== thing) }),
            ...others.map((one) => seat(one, { lets: all })),
          ],
          {
            version: 2,
            kind: "chapter",
            settings: { ...CHAPTER_START, [thing]: "admins" },
          },
        ),
      );
    },
  },
  out("left"),
  out("removed"),
];
