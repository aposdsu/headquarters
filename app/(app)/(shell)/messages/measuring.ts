import type {
  Command,
  Connection,
  ConnectionState,
  MessagesEvent,
  Refusal,
} from "@/lib/messages/contract";
import {
  delayOf,
  FEATURE_OF,
  sizeOf,
  type ChatSize,
  type Feature,
  type NotSent,
} from "@/lib/messages/measure";
import { hideErrorMessages, measure } from "@/lib/posthog";
import type { ChapterChats } from "./chapter/hq";
import type { MessagesModel } from "./model";
import type { MessagesService } from "./service";

// Watches how Messages is used and what goes wrong in it, from the outside: what
// goes over the connection, what HQ is asked for and what the model keeps. Only
// the kinds in lib/messages/measure.ts are ever noted, never a word or an id.

/** Does it without ever getting in the way: Messages works when measuring doesn't. */
function quietly(note: () => void) {
  try {
    note();
  } catch {
    // Only the measuring is lost.
  }
}

// ---- A visit ----

type Visit = {
  openedChat: boolean;
  wrote: boolean;
  sent: boolean;
  features: Set<Feature>;
  sizes: Set<ChatSize>;
  /** How long each message took to reach the service. */
  delays: number[];
};

/** Closing the page and opening the small window is one visit. */
const MOVES_WITHIN_MS = 2_000;

let visit: Visit | null = null;
/** How many places in this tab show Messages. */
let places = 0;
/** The open chat's size, for a visit that starts with it on screen. */
let onScreen: ChatSize | null = null;
let leaving: ReturnType<typeof setTimeout> | undefined;
let watching = false;

function begin() {
  if (visit || places === 0 || document.visibilityState === "hidden") return;
  visit = {
    openedChat: onScreen !== null,
    wrote: false,
    sent: false,
    features: new Set(),
    sizes: new Set(onScreen ? [onScreen] : []),
    delays: [],
  };
}

function end() {
  clearTimeout(leaving);
  if (!visit) return;
  const { openedChat, wrote, sent, features, sizes, delays } = visit;
  visit = null;
  delays.sort((a, b) => a - b);
  const usual = delays[Math.floor((delays.length - 1) / 2)];
  const slowest = delays.at(-1);
  measure(
    "messages visit",
    {
      opened_chat: openedChat,
      started_writing: wrote,
      sent,
      features: [...features],
      chat_sizes: [...sizes],
      usual_delivery: usual === undefined ? undefined : delayOf(usual),
      slowest_delivery: slowest === undefined ? undefined : delayOf(slowest),
    },
    { now: true },
  );
}

function arrive() {
  places++;
  clearTimeout(leaving);
  if (!watching) {
    watching = true;
    // A phone often ends a hidden page without another word, so a visit ends as
    // the page is hidden, and coming back is a new one.
    document.addEventListener("visibilitychange", () =>
      document.visibilityState === "hidden" ? end() : begin(),
    );
    window.addEventListener("pagehide", end);
    window.addEventListener("pageshow", begin);
  }
  begin();
}

function leave() {
  places--;
  if (places > 0) return;
  onScreen = null;
  clearTimeout(leaving);
  leaving = setTimeout(end, MOVES_WITHIN_MS);
}

const used = (feature: Feature) => void visit?.features.add(feature);

// ---- What goes wrong ----

/** The most of one kind a page tells of: a phone on a bad train loses it all day. */
const MOST = 10;
const told = new Map<string, number>();

function mayTell(what: string): boolean {
  const times = (told.get(what) ?? 0) + 1;
  told.set(what, times);
  return times <= MOST;
}

const notSent = (reason: NotSent) => {
  if (mayTell(`not sent ${reason}`)) measure("messages not sent", { reason });
};
const lost = (reason: "dropped" | "offline" | "gave up" | "paused") => {
  if (mayTell(`lost ${reason}`))
    measure("messages connection lost", { reason });
};

// ---- The connection ----

function noteCommand(command: Command) {
  const feature = FEATURE_OF[command.type];
  if (feature) used(feature);
  if (command.type === "list") {
    if (command.search) used("search");
    if (command.only) used("filters");
  }
  if (command.type === "open" && visit) visit.openedChat = true;
  if (command.type === "leave") onScreen = null;
  if (command.type !== "send") return;
  if (visit) visit.sent = true;
  if (command.replyTo) used("replies");
  if (command.mentions?.length) used("mentions");
  if (command.event) used("event cards");
  if (command.poll) used("polls");
  if (command.silent) used("silent messages");
}

/** The connection as it is, with what goes over it noted. */
function watched(
  connection: Connection,
  model: MessagesModel,
  hasEnded: () => boolean,
): Connection {
  /** Which message each "send" was for, and when it was first handed over. */
  const sends = new Map<string, string>();
  const handedAt = new Map<string, number>();
  const refusals = new Map<string, Refusal>();
  let accessEnded = false;
  let was = connection.state.is;
  let { drafts, unsent } = model.state;
  const failedNow = () =>
    new Set(unsent.flatMap((one) => (one.state === "failed" ? one.id : [])));
  let failed = failedNow();

  const settled = (messageId: string) => {
    handedAt.delete(messageId);
    refusals.delete(messageId);
  };

  function noteEvent(event: MessagesEvent) {
    if (event.type === "chat") {
      onScreen = sizeOf(event.chat.size);
      visit?.sizes.add(onScreen);
    }
    if (event.type === "ended") accessEnded = true;
    if (event.type !== "sent" && event.type !== "refused") return;
    const messageId = sends.get(event.requestId ?? "");
    if (messageId === undefined) return;
    sends.delete(event.requestId!);
    if (event.type === "refused") {
      refusals.set(messageId, event.why);
      return;
    }
    visit?.delays.push(performance.now() - handedAt.get(messageId)!);
    settled(messageId);
  }

  function noteState(next: ConnectionState) {
    const before = was;
    was = next.is;
    if (next.is === before) return;
    if (next.is === "paused") lost("paused");
    else if (next.is === "stopped")
      // Signing out stops it too, and is told of just after.
      queueMicrotask(() => hasEnded() || lost("gave up"));
    else if (before === "open" && !accessEnded)
      lost(next.is === "offline" ? "offline" : "dropped");
    if (next.is === "open") accessEnded = false;
  }

  function noteModel() {
    const { state } = model;
    if (state.drafts !== drafts) {
      const before = drafts;
      drafts = state.drafts;
      if (visit && Object.keys(drafts).some((id) => drafts[id] !== before[id]))
        visit.wrote = true;
    }
    if (state.unsent === unsent) return;
    unsent = state.unsent;
    const before = failed;
    failed = failedNow();
    for (const id of failed) {
      if (before.has(id)) continue;
      const { is } = connection.state;
      notSent(
        refusals.get(id) ??
          (is === "paused" || is === "stopped" ? is : "no-answer"),
      );
      settled(id);
    }
  }

  const stops = [
    connection.onEvent((event) => quietly(() => noteEvent(event))),
    connection.onState((next) => quietly(() => noteState(next))),
    model.subscribe(() => quietly(noteModel)),
  ];

  return {
    get state() {
      return connection.state;
    },
    get address() {
      return connection.address;
    },
    send(command) {
      quietly(() => {
        noteCommand(command);
        if (command.type !== "send") return;
        const { requestId, messageId } = command;
        sends.set(requestId, messageId);
        if (!handedAt.has(messageId))
          handedAt.set(messageId, performance.now());
      });
      return connection.send(command);
    },
    onEvent: (listener) => connection.onEvent(listener),
    onState: (listener) => connection.onState(listener),
    retry: () => connection.retry(),
    close() {
      for (const stop of stops) stop();
      quietly(leave);
      connection.close();
    },
  };
}

// ---- What HQ is asked for ----

/** The same function, noted as a feature that was used. */
const noting =
  <A extends unknown[], R>(feature: Feature, run: (...args: A) => R) =>
  (...args: A): R => {
    used(feature);
    return run(...args);
  };

const watchedChapter = (chapter: ChapterChats): ChapterChats => ({
  ...chapter,
  create: noting("chapter chats", chapter.create),
  setPeople: noting("chapter chats", chapter.setPeople),
  setPermission: noting("chapter chats", chapter.setPermission),
  setAdmin: noting("chapter chats", chapter.setAdmin),
  setEarlier: noting("chapter chats", chapter.setEarlier),
  remove: noting("chapter chats", chapter.remove),
  bringBack: noting("chapter chats", chapter.bringBack),
  saveDetails: noting("chapter chats", chapter.saveDetails),
});

/** Messages as it is, with how it's used and what goes wrong measured. */
export function measured(
  service: MessagesService | null,
  model: MessagesModel,
): MessagesService | null {
  hideErrorMessages();
  if (!service) return null;
  return {
    ...service,
    connect(told) {
      let ended = false;
      const connection = service.connect({
        signedOut() {
          ended = true;
          told?.signedOut();
        },
        gone(why) {
          ended = true;
          told?.gone(why);
        },
      });
      quietly(arrive);
      return watched(connection, model, () => ended);
    },
    chapter: service.chapter && watchedChapter(service.chapter),
    startChat(memberIds, name) {
      used(memberIds.length > 1 ? "new groups" : "new chats");
      return service.startChat(memberIds, name);
    },
    report: noting("reports", service.report),
    block: noting("blocking", service.block),
    unblock: noting("blocking", service.unblock),
    addPeople: noting("group people", service.addPeople),
    removePerson: noting("group people", service.removePerson),
    setAdmin: noting("group people", service.setAdmin),
    leaveGroup: noting("leaving groups", service.leaveGroup),
    saveDetails: noting("group details", service.saveDetails),
  };
}
