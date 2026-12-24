// Everything that passes between a browser, HQ and the messages service. All
// three import this one file, so what one sends is what another expects: it
// fails the type check when it's written wrong, and it's refused when it runs.
//
// What every chat needs is here. Each other feature adds its commands, events
// and calls in a file of its own in parts/.

import { z } from "zod";
import {
  asked,
  askedInChat,
  nothing,
  part,
  type CallShape,
  type ContractPart,
} from "./part.ts";
import parts from "./parts/index.generated.ts";
import {
  askedMentions,
  at,
  chatItem,
  chatState,
  chatView,
  id,
  line,
  LIMITS,
  memberState,
  messageId,
  messageView,
  personView,
  serviceSettings,
  version,
} from "./shapes.ts";

export * from "./shapes.ts";

/**
 * Why something was refused. A chat this member isn't in and one that doesn't
 * exist are both "not-found".
 */
export const refusal = z.enum([
  /** It doesn't fit the contract. */
  "bad-request",
  "empty",
  "too-long",
  "not-found",
  /** `may` says no. */
  "not-allowed",
  /** The message was deleted or removed, or this member can't see it. */
  "gone",
  /** The other person can't get messages, whatever the reason. */
  "cant-get-messages",
  "sending-off",
  "read-only",
  "too-fast",
  "day-limit",
  "chat-day-limit",
  "files-day-limit",
  "links-day-limit",
  "search-day-limit",
  "space-full",
  "edit-too-late",
  "poll-ended",
  "pinned-chats-full",
  /** The daily limit of the whole service. */
  "paused",
  /** Closed while it's being restored. */
  "closed",
  "failed",
]);
export type Refusal = z.infer<typeof refusal>;

/** What's true of this member in every chat. */
export const you = z.object({
  memberId: id,
  maySend: z.boolean(),
  showSeen: z.boolean(),
  showOnline: z.boolean(),
  blocked: z.array(id),
});

/** A poll as it's sent; the question is the message's text. */
const newPoll = z.object({
  options: z
    .array(
      z
        .string()
        .max(LIMITS.pollOption)
        .refine((option) => option.trim() !== "", {
          error: "an option has words",
        }),
    )
    .min(2)
    .max(LIMITS.pollOptions)
    .refine(
      (options) =>
        new Set(options.map((o) => o.trim().toLowerCase())).size ===
        options.length,
      { error: "two options are the same" },
    ),
  many: z.boolean(),
});

/**
 * A message. When its chat is the one open in the tab that sends it, that also
 * marks the chat read up to it, as "read" does. One sent from anywhere else,
 * such as after waiting offline, leaves what came in meanwhile unread, because
 * nobody has had that on screen.
 */
const send = z
  .object({
    type: z.literal("send"),
    ...askedInChat,
    /** Made by the browser, so sending it again never doubles it. */
    messageId: id,
    text: z.string().max(LIMITS.text),
    replyTo: messageId.optional(),
    /** One the service doesn't allow is left out, and stays plain words. */
    mentions: askedMentions.optional(),
    /** Files already sent to their addresses. */
    files: z.array(id).max(LIMITS.files).optional(),
    /** The event it shares. An event's address in the text is only a link. */
    event: id.optional(),
    poll: newPoll.optional(),
    /** Whether the first link shows its card. */
    card: z.boolean().optional(),
    /** Notifies nobody. */
    silent: z.boolean().optional(),
  })
  .superRefine((message, ctx) => {
    const words = message.text.trim() !== "";
    const holds = (message.files?.length ?? 0) > 0 || message.event;
    if (!words && (message.poll || !holds))
      ctx.addIssue({ code: "custom", path: ["text"], message: "empty" });
    if (message.poll && message.text.length > LIMITS.pollQuestion)
      ctx.addIssue({ code: "custom", path: ["text"], message: "too long" });
  });

const core = part({
  commands: [
    /** 30 chats, pinned ones first, then the latest message first. */
    z.object({
      type: z.literal("list"),
      ...asked,
      /** The last chat already listed. */
      after: id.optional(),
      only: z.enum(["unread", "groups", "archived"]).optional(),
      /** Part of a chat's name or of someone's in it, archived chats included. */
      search: z.string().max(200).optional(),
    }),
    /** The chat that's now on screen, and its newest messages. */
    z.object({
      type: z.literal("open"),
      ...askedInChat,
      /** Goes to this message, with 25 on each side. */
      around: messageId.optional(),
    }),
    /** No chat is on screen any more. Leaving a group is an action in HQ. */
    z.object({ type: z.literal("leave"), ...asked }),
    z.object({ type: z.literal("older"), ...askedInChat, before: messageId }),
    z.object({ type: z.literal("newer"), ...askedInChat, after: messageId }),
    send,
    z.object({ type: z.literal("read"), ...askedInChat, upTo: messageId }),
    /** Whether the tab is on screen, and whether it's showing Messages. */
    z.object({
      type: z.literal("visible"),
      ...asked,
      visible: z.boolean(),
      messages: z.boolean(),
    }),
  ],
  events: [
    /** Answers "list". */
    z.object({
      type: z.literal("list"),
      ...asked,
      you,
      chats: z.array(chatView),
      more: z.boolean(),
      /** Chats with something unread, without muted and archived ones. */
      unread: z.int().nonnegative(),
      archived: z.int().nonnegative(),
      archivedUnread: z.int().nonnegative(),
      /** When the first of their mutes ends, which nothing is sent about. */
      muteEnds: at.nullable().optional(),
      /**
       * The chats they ever deleted for themselves, with the number of the last
       * message each had: a tab drops what it kept up to there. Not with a later
       * part of the list.
       */
      cleared: z
        .array(z.object({ chatId: id, upTo: z.int().positive() }))
        .optional(),
    }),
    /** Answers "open". */
    z.object({
      type: z.literal("chat"),
      ...asked,
      chat: chatView,
      people: z.array(personView),
      /** Oldest first. */
      items: z.array(chatItem),
      older: z.boolean(),
      newer: z.boolean(),
      /** There are earlier ones this member isn't shown. */
      hidden: z.boolean(),
      firstUnread: messageId.nullable(),
    }),
    /** Answers "older" and "newer", oldest first. */
    z.object({
      type: z.literal("page"),
      ...asked,
      chatId: id,
      items: z.array(chatItem),
      more: z.boolean(),
      /** Nothing is older, but there are earlier ones this member isn't shown. */
      hidden: z.boolean(),
    }),
    /**
     * A new message or line in one of their chats. The tab that sent a message
     * gets "sent" and not this; the member's other tabs get this.
     */
    z.object({ type: z.literal("message"), item: chatItem }),
    /**
     * Messages that changed, and the chat itself when something about it did. A
     * reaction or an edit comes without it, also to the chat's last message, so
     * a tab puts the new one there.
     */
    z.object({
      type: z.literal("changed"),
      chatId: id,
      messages: z.array(messageView),
      chat: chatView.nullable(),
      /** Its people, when they changed. */
      people: z.array(personView).nullable(),
    }),
    /** Something about this member changed. */
    z.object({ type: z.literal("you"), you }),
    /** Answers "send", and answers a repeat the same. */
    z.object({
      type: z.literal("sent"),
      ...asked,
      chatId: id,
      messageId: id,
      n: z.int().positive(),
      at,
      /**
       * The message as it is now, when the tab that sent it can't tell: it was
       * sent with mentions, or this is a repeat and it has changed since.
       */
      message: messageView.optional(),
    }),
    /** Answers every command that has nothing more to say. */
    z.object({ type: z.literal("done"), ...asked }),
    z.object({
      type: z.literal("refused"),
      /** Null when what was sent couldn't be read far enough to have one. */
      requestId: id.nullable(),
      why: refusal,
      /** When a limit starts again. */
      until: at.optional(),
    }),
    /** Reconnects without asking HQ. A tab keeps the newest, in memory only. */
    z.object({ type: z.literal("pass"), pass: z.string(), until: at }),
    /** The whole service has reached the day's limit. */
    z.object({ type: z.literal("paused"), until: at }),
    /** Access ended. A browser that's still signed in asks HQ again after this. */
    z.object({ type: z.literal("ended"), askAgainAt: at }),
  ],
  calls: [
    {
      name: "chat",
      to: "service",
      key: "call",
      method: "PUT",
      path: "/v1/chats/{id}",
      body: z.object({
        state: chatState,
        lines: z.array(line).max(100),
        /** The restore that asked for it, which it opens the chat after. */
        restored: id.optional(),
      }),
      answer: z.object({
        /** The version it holds now, which is newer when this one was late. */
        version,
        /** The chat is still closed for a restore. */
        closed: z.literal(true).optional(),
      }),
    },
    {
      name: "member",
      to: "service",
      key: "call",
      method: "PUT",
      path: "/v1/members/{id}",
      body: memberState,
      answer: z.object({
        version,
        /** Of the devices it was sent, those that no longer take pushes. */
        gone: z.array(z.string()).optional(),
      }),
    },
    {
      name: "settings",
      to: "service",
      key: "call",
      method: "PUT",
      path: "/v1/settings",
      body: serviceSettings,
      answer: z.object({ version }),
    },
    {
      /** Closes the connections of members whose access ended at this time. */
      name: "close",
      to: "service",
      key: "call",
      method: "POST",
      path: "/v1/members/close",
      body: z.object({
        memberIds: z.array(id).min(1).max(LIMITS.membersInACall),
        endedAt: at,
      }),
      answer: nothing,
    },
    {
      /** Compares every chat's version, for the daily check. */
      name: "versions",
      to: "service",
      key: "call",
      method: "POST",
      path: "/v1/versions",
      body: z.object({
        chats: z.array(z.object({ id, version })).max(20_000),
      }),
      answer: z.object({
        /** Chats whose state HQ has to send again. */
        send: z.array(id),
        /** Chats the service has and HQ doesn't. */
        unknown: z.array(id),
      }),
    },
  ],
});

// ---- The lists, with what each part adds ----

type Part = typeof core | (typeof parts)[number];
type Some<T> = readonly [T, ...T[]];
const all: readonly ContractPart[] = [core, ...parts];

const commandSchema = z.discriminatedUnion(
  "type",
  all.flatMap((p) => p.commands) as unknown as Some<Part["commands"][number]>,
);
const eventSchema = z.discriminatedUnion(
  "type",
  all.flatMap((p) => p.events) as unknown as Some<Part["events"][number]>,
);

/** Anything a browser sends over the connection. */
export type Command = z.infer<typeof commandSchema>;
export type CommandType = Command["type"];
export type CommandOf<T extends CommandType> = Extract<Command, { type: T }>;
/** Anything the service sends a browser over the connection. */
export type MessagesEvent = z.infer<typeof eventSchema>;
export type EventType = MessagesEvent["type"];
export type EventOf<T extends EventType> = Extract<MessagesEvent, { type: T }>;

/** Every command's name, so a test can try each one. */
export const COMMANDS: readonly CommandType[] = commandSchema.options.map(
  (option) => option.shape.type.value,
);

export type Call = Part["calls"][number];
export type CallName = Call["name"];
export type CallOf<N extends CallName> = Extract<Call, { name: N }>;
/** What a call sends; null for one with no body. */
export type CallBody<N extends CallName> = CallOf<N>["body"] extends z.ZodType
  ? z.infer<CallOf<N>["body"]>
  : null;
export type CallAnswer<N extends CallName> = z.infer<CallOf<N>["answer"]>;

export const CALLS = all.flatMap((p) => p.calls) as unknown as readonly Call[];

export function callNamed<N extends CallName>(name: N): CallOf<N> {
  return CALLS.find((call) => call.name === name) as CallOf<N>;
}

/** A call's path, with the id it's about in its place. */
export function callPath(name: CallName, about?: string): string {
  const { path }: CallShape = callNamed(name);
  if (path.includes("{id}") !== (about !== undefined)) {
    throw new Error(
      path.includes("{id}")
        ? `The call "${name}" needs the id it's about.`
        : `The call "${name}" isn't about one id.`,
    );
  }
  return path.replace("{id}", encodeURIComponent(about ?? ""));
}

/** Which call a request is, and the id it's about. */
export function matchCall(
  to: CallShape["to"],
  method: string,
  pathname: string,
): { call: Call; about: string | null } | null {
  for (const call of CALLS) {
    if (call.to !== to || call.method !== method) continue;
    const [before, after] = call.path.split("{id}");
    if (after === undefined) {
      if (pathname === call.path) return { call, about: null };
      continue;
    }
    if (!pathname.startsWith(before) || !pathname.endsWith(after)) continue;
    const about = id.safeParse(
      pathname.slice(before.length, pathname.length - after.length),
    );
    if (about.success) return { call, about: about.data };
  }
  return null;
}

// ---- Reading what arrives ----

/**
 * What was read, or why it doesn't fit. `reason` names the field and the rule
 * and holds nothing that was sent, so it can be logged.
 */
export type Read<T> =
  { ok: true; value: T } | { ok: false; why: Refusal; reason: string };

function read<T>(schema: z.ZodType<T>, value: unknown): Read<T> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return { ok: true, value: parsed.data };
  const { issues } = parsed.error;
  const reasons = issues.slice(0, 5).map((issue) => {
    const where = issue.path.map(String).join(".") || "it";
    // Only this contract's own checks have words of their own.
    return `${where}: ${issue.code === "custom" ? issue.message : issue.code}`;
  });
  const text = issues.find((issue) => issue.path.join() === "text");
  const why =
    text?.code === "too_big" || text?.message === "too long"
      ? "too-long"
      : text?.message === "empty"
        ? "empty"
        : "bad-request";
  return { ok: false, why, reason: reasons.join("; ") };
}

function readText<T>(schema: z.ZodType<T>, text: string): Read<T> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // The parser's own message quotes what was sent.
    return { ok: false, why: "bad-request", reason: "it: not JSON" };
  }
  return read(schema, value);
}

/**
 * Reads one thing a browser sent over the connection. When it's refused,
 * `requestId` is the one it had, if it had one, so the answer can name it.
 */
export function readCommand(
  sent: string,
): Read<Command> & { requestId: string | null } {
  if (new TextEncoder().encode(sent).length > LIMITS.commandBytes) {
    return {
      ok: false,
      why: "too-long",
      reason: "it: too big",
      requestId: null,
    };
  }
  const command = readText(commandSchema, sent);
  if (command.ok) return { ...command, requestId: command.value.requestId };
  const named = readText(z.object(asked), sent);
  return { ...command, requestId: named.ok ? named.value.requestId : null };
}

/** Reads one thing the service sent a browser. */
export function readEvent(sent: string): Read<MessagesEvent> {
  return readText(eventSchema, sent);
}

/** Reads a call's body. One with none has to be empty. */
export function readBody<N extends CallName>(
  name: N,
  body: string,
): Read<CallBody<N>> {
  const { body: schema }: CallShape = callNamed(name);
  if (schema) return readText(schema as z.ZodType<CallBody<N>>, body);
  return body === ""
    ? { ok: true, value: null as CallBody<N> }
    : { ok: false, why: "bad-request", reason: "it: has a body" };
}

/** Reads what a call was answered. */
export function readAnswer<N extends CallName>(
  name: N,
  body: string,
): Read<CallAnswer<N>> {
  const { answer }: CallShape = callNamed(name);
  return readText(answer as z.ZodType<CallAnswer<N>>, body);
}

// ---- The connection ----

export const CONNECT_PATH = "/v1/connect";
export const STATUS_PATH = "/v1/status";
/** What anyone can ask the service: whether it's up, and until when it's paused. */
export const status = z.object({
  ok: z.boolean(),
  pausedUntil: at.nullable(),
});

/** The subprotocol the service answers with, alone: never the one with the token. */
export const PROTOCOL = "app-messages.v1";
const TOKEN_PROTOCOL = "token.";

/** What a tab offers, so the token or pass stays out of addresses and logs. */
export function offerProtocols(tokenOrPass: string): string[] {
  return [PROTOCOL, TOKEN_PROTOCOL + tokenOrPass];
}

/** The token or pass in a `Sec-WebSocket-Protocol` header, or null. */
export function offeredToken(header: string | null): string | null {
  const offered = (header ?? "").split(",").map((one) => one.trim());
  if (!offered.includes(PROTOCOL)) return null;
  const tokens = offered.filter((one) => one.startsWith(TOKEN_PROTOCOL));
  return tokens.length === 1 ? tokens[0].slice(TOKEN_PROTOCOL.length) : null;
}

/** Sent while a tab is visible, and answered without waking the service. */
export const PING = "ping";
export const PONG = "pong";

/** Why the service closed a connection. */
export const CLOSED = {
  /** Access ended: an "ended" event came first. */
  ended: 4001,
  /** 12 hours since the token: ask HQ for a new one. */
  signInAgain: 4002,
  /** This member opened more than 10. */
  tooMany: 4003,
  /** It sent too much, too fast. */
  tooFast: 4004,
  /** The day's limit is reached. */
  paused: 4005,
} as const;

/** How a tab's connection is doing. */
export type ConnectionState =
  | { is: "connecting" }
  | { is: "open" }
  | { is: "reconnecting" }
  | { is: "offline" }
  /** It gave up after several tries, or access ended, until `retry` is called. */
  | { is: "stopped" }
  | { is: "paused"; until: number };

/**
 * A tab's connection as the screens use it. The live one and the stand-in are
 * both one of these.
 */
export interface Connection {
  readonly state: ConnectionState;
  /** The service's own address, which every file's path is on. Empty until HQ has said. */
  readonly address: string;
  /**
   * While it isn't open, a message waits and goes in order once it is, and
   * anything else isn't sent. The first "list" and "open" wait too, while it's
   * connecting. A new message isn't taken while it's paused or once access has
   * ended; one already waiting is kept.
   *
   * When it opens again, the last "list" and "open" are sent again by
   * themselves, and so answered again.
   */
  send(command: Command): "sent" | "waiting" | "not-sent";
  /** Calls back with everything that arrives, until the answer is called. */
  onEvent(listener: (event: MessagesEvent) => void): () => void;
  onState(listener: (state: ConnectionState) => void): () => void;
  retry(): void;
  close(): void;
}
