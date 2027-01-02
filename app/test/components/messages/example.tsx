"use client";

import { Hand } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Toaster } from "@/components/ui/toaster";
import { MessagesPage } from "@/app/(app)/(shell)/messages/messages";
import type { ScreenPart } from "@/app/(app)/(shell)/messages/part";
import type { MessagesService } from "@/app/(app)/(shell)/messages/service";
import {
  standInService,
  type StandIn,
} from "@/app/(app)/(shell)/messages/stand-in-service";
import type { Addresses } from "@/app/(app)/(shell)/messages/use-view";
import { callPath } from "@/lib/messages/contract";
import { now } from "@/server/clock";
import { loadStandIn } from "@/lib/messages/load-stand-in";
import { signCall } from "@/lib/messages/sign";
import { StartPostHog } from "../../posthog/start";
import { CHAT_IDS, EVERYONE, madeUpChats, PEOPLE, type ChatKey } from "./chats";
import { stage, type Moment, type Staged } from "./moments";

/** What a test can make happen, sent as a "messages-test" event on the window. */
type Happening =
  | {
      kind: "receive";
      chat: ChatKey;
      from: keyof typeof PEOPLE;
      text: string;
      /** The event it shares. */
      event?: string;
      /** The words of the message it answers. */
      replyTo?: string;
    }
  /** Someone pins the message that says this, or unpins with none. */
  | {
      kind: "pin";
      chat: ChatKey;
      from: keyof typeof PEOPLE;
      message?: string;
    }
  /** Hannah takes Alex out of a group she runs, or adds them back. */
  | { kind: "removed" | "added"; chat: ChatKey }
  | { kind: "offline" | "online" | "reconnecting" | "answer" }
  /** Someone changes a message, named by its words now. */
  | (Change & { kind: "react"; emoji: string })
  | (Change & { kind: "edit"; text: string })
  | (Change & { kind: "delete" })
  /** An officer turns this member's sending off. */
  | { kind: "sending-off" }
  /** Something in the page breaks, with this message. */
  | { kind: "throw"; text: string };
type Change = { chat: ChatKey; from: keyof typeof PEOPLE; message: string };

/**
 * The page keeps its own address, with the chat in the query: its id, as the
 * real page has. A test can open one by its short name.
 */
const ADDRESSES: Addresses = {
  read(_, search) {
    const chat = search.get("chat");
    return {
      chatId: chat ? (CHAT_IDS[chat as ChatKey] ?? chat) : null,
      about: chat !== null && search.has("about"),
    };
  },
  write({ chatId, about }, search) {
    search.delete("chat");
    search.delete("about");
    if (chatId) search.set("chat", chatId);
    if (about) search.set("about", "1");
    const query = search.toString();
    return `/test/components/messages${query ? `?${query}` : ""}`;
  },
};

const WAVE: ScreenPart[] = [
  {
    commands: [
      {
        order: 10,
        name: "wave",
        says: "Wave at everyone",
        icon: Hand,
        run: ({ box, rest }) => box.send(`👋 ${rest}`.trim()),
      },
    ],
  },
];

async function load(
  timeZone: string,
  moment: Moment | null,
  chat: string | null,
): Promise<MessagesService | null> {
  const made = await loadStandIn();
  if (!made) return null;
  const { muted, fresh, ...start } = madeUpChats(now().getTime(), timeZone);
  let clock: number | null = null;
  const standIn = made.createStandIn({
    start,
    now: () => clock ?? now().getTime(),
  });
  const chatIds = start.chats.map(({ id }) => id);
  await readAll(standIn, chatIds);
  for (const { at, ...message } of fresh) {
    clock = at;
    standIn.write(message);
  }
  clock = null;
  const serviceFor = (me: (typeof EVERYONE)[number]) =>
    standInService(standIn, made.STAND_IN_SECRETS, {
      me,
      people:
        moment === "no-one-else"
          ? []
          : EVERYONE.filter((person) => person !== me),
      chatIds,
      startsRefused:
        moment === "chats-hour-limit"
          ? "You've started a lot of chats. Wait an hour and try again."
          : undefined,
    });
  const service = serviceFor(PEOPLE.ak);
  const hannahs = serviceFor(PEOPLE.hp);
  return {
    ...service,
    ...(moment === "report-fails" && { report: async () => false }),
    connect() {
      const staged = stage(standIn, service.connect(), {
        moment,
        chat,
        muted,
      });
      const stop = listen(standIn, staged, hannahs);
      const { close } = staged;
      staged.close = () => {
        stop();
        close();
      };
      return staged;
    },
  };
}

/** Reads every chat to its end, as Alex would have by now. */
async function readAll(standIn: StandIn, chatIds: readonly string[]) {
  const connection = standIn.connect(PEOPLE.ak.id);
  await new Promise<void>((done) => {
    let left = chatIds.length;
    connection.onEvent((event) => {
      if (event.type === "done" && --left === 0) done();
      const last = event.type === "chat" && event.items.at(-1);
      if (!last) return;
      const { id: upTo, chatId } = last;
      const requestId = crypto.randomUUID();
      connection.send({ type: "read", requestId, chatId, upTo });
    });
    for (const chatId of chatIds)
      connection.send({ type: "open", requestId: crypto.randomUUID(), chatId });
  });
  connection.close();
}

/** The id of the message in a chat that says exactly this now. */
function saying(standIn: StandIn, chat: ChatKey, words: string): string {
  const id = standIn.held.messageSaying(CHAT_IDS[chat], words);
  if (!id) throw new Error(`Nothing in ${chat} says that.`);
  return id;
}

function change(
  standIn: StandIn,
  it: Extract<Happening, { kind: "react" | "edit" | "delete" }>,
) {
  const at = {
    chatId: CHAT_IDS[it.chat],
    messageId: saying(standIn, it.chat, it.message),
  };
  const why = standIn.change(
    PEOPLE[it.from].id,
    it.kind === "react"
      ? { type: "react", ...at, emoji: it.emoji }
      : it.kind === "edit"
        ? { type: "edit", ...at, text: it.text }
        : { type: "delete", ...at },
  );
  if (why) throw new Error(`The stand-in refused it: ${why}.`);
}

/** As HQ says it, in a signed call. */
async function turnSendingOff(standIn: StandIn) {
  const loaded = await loadStandIn();
  const state = standIn.held.member(PEOPLE.ak.id);
  if (!loaded || !state) return;
  const call = {
    method: "PUT",
    path: callPath("member", PEOPLE.ak.id),
    body: JSON.stringify({
      ...state,
      version: state.version + 1,
      maySend: false,
    }),
  };
  await standIn.fetch(`https://messages.invalid${call.path}`, {
    method: call.method,
    body: call.body,
    headers: await signCall(loaded.STAND_IN_SECRETS, call, now().getTime()),
  });
}

function listen(standIn: StandIn, staged: Staged, hannahs: MessagesService) {
  const happen = (e: Event) => {
    const it = (e as CustomEvent<Happening>).detail;
    switch (it.kind) {
      case "receive":
        standIn.write({
          chatId: CHAT_IDS[it.chat],
          from: PEOPLE[it.from].id,
          text: it.text,
          event: it.event,
          replyTo: it.replyTo && saying(standIn, it.chat, it.replyTo),
        });
        break;
      case "pin": {
        const messageId = it.message
          ? saying(standIn, it.chat, it.message)
          : null;
        const chatId = CHAT_IDS[it.chat];
        const why = standIn.pin(PEOPLE[it.from].id, { chatId, messageId });
        if (why) throw new Error(`The stand-in refused it: ${why}.`);
        break;
      }
      case "react":
      case "edit":
      case "delete":
        change(standIn, it);
        break;
      case "sending-off":
        void turnSendingOff(standIn);
        break;
      case "removed":
        void hannahs.removePerson(CHAT_IDS[it.chat], PEOPLE.ak.id);
        break;
      case "added":
        void hannahs.addPeople(CHAT_IDS[it.chat], [PEOPLE.ak.id]);
        break;
      case "offline":
        standIn.behave({ offline: true });
        break;
      case "reconnecting":
        standIn.behave({ lost: "reconnecting" });
        break;
      case "online":
        standIn.behave({ offline: false, lost: null });
        break;
      case "answer":
        staged.answer();
        break;
      case "throw":
        throw new Error(it.text);
    }
  };
  window.addEventListener("messages-test", happen);
  return () => window.removeEventListener("messages-test", happen);
}

export function MessagesExample({ timeZone }: { timeZone: string }) {
  const search = useSearchParams();
  // As the page was opened: moving about it doesn't start it again.
  const [{ loads, parts }] = useState(() => {
    const moment = search.get("moment") as Moment | null;
    const chat = search.get("chat");
    return {
      loads: () => load(timeZone, moment, chat),
      parts: search.has("commands") ? WAVE : undefined,
    };
  });
  const posthog = search.get("posthog");
  return (
    <>
      {posthog && (
        <StartPostHog
          recordVisits={posthog === "on"}
          data-testid="posthog"
          className="sr-only"
        />
      )}
      <MessagesPage
        load={loads}
        timeZone={timeZone}
        addresses={ADDRESSES}
        parts={parts}
      />
      <Toaster />
    </>
  );
}
