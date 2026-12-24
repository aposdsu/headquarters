import type { CommandType, Refusal } from "./contract.ts";

// Everything PostHog may be told about how Messages works: these events, with
// these names and these values. Nothing here takes free text, so what someone
// wrote, a name, an id, an address or a file's name can't be passed, and
// `onlyMeasured` is the last check before an event leaves.
//
// To add one, put its word in a list here. A new command or a new reason for
// refusing doesn't compile until it's given its place below.

/** Why a message wasn't sent: what the service answered, or that it didn't. */
const NOT_SENT = {
  "bad-request": true,
  empty: true,
  "too-long": true,
  "not-found": true,
  "not-allowed": true,
  gone: true,
  "cant-get-messages": true,
  "sending-off": true,
  "read-only": true,
  "too-fast": true,
  "day-limit": true,
  "chat-day-limit": true,
  "files-day-limit": true,
  "links-day-limit": true,
  "search-day-limit": true,
  "space-full": true,
  "edit-too-late": true,
  "poll-ended": true,
  "pinned-chats-full": true,
  paused: true,
  closed: true,
  failed: true,
  /** The service didn't answer in time. */
  "no-answer": true,
  /** There was no connection, and nothing was trying for one. */
  stopped: true,
} satisfies Record<Refusal | "no-answer" | "stopped", true>;

const FEATURES = [
  "search",
  "searching a chat",
  "filters",
  "new chats",
  "new groups",
  "replies",
  "mentions",
  "event cards",
  "polls",
  "silent messages",
  "reactions",
  "editing",
  "deleting messages",
  "pinned messages",
  "pinned chats",
  "muting",
  "archiving",
  "deleting chats",
  "marking read or unread",
  "removing messages",
  "reports",
  "blocking",
  "group people",
  "group details",
  "leaving groups",
  "chapter chats",
] as const;
export type Feature = (typeof FEATURES)[number];

/**
 * Which feature each command is part of. Null for those that are no feature of
 * their own, for Media, which a one-to-one's page opens with, and for what has
 * no screen yet: photos, files and links' cards. Give those a word in FEATURES
 * when they do.
 */
export const FEATURE_OF = {
  list: null,
  open: null,
  leave: null,
  older: null,
  newer: null,
  send: null,
  read: null,
  visible: null,
  typing: null,
  "pin-chat": "pinned chats",
  mute: "muting",
  archive: "archiving",
  "delete-chat": "deleting chats",
  mark: "marking read or unread",
  edit: "editing",
  delete: "deleting messages",
  pin: "pinned messages",
  react: "reactions",
  remove: "removing messages",
  attach: null,
  links: null,
  "read-link": null,
  "remove-card": null,
  media: null,
  vote: "polls",
  "end-poll": "polls",
  voters: "polls",
  search: "searching a chat",
} satisfies Record<CommandType, Feature | null>;

// ---- Bands ----

const CHAT_SIZES = ["2", "3 to 20", "over 20"] as const;
export type ChatSize = (typeof CHAT_SIZES)[number];
export const sizeOf = (people: number): ChatSize =>
  people <= 2 ? "2" : people <= 20 ? "3 to 20" : "over 20";

const DELAYS = ["under 1 s", "1 to 3 s", "3 to 10 s", "over 10 s"] as const;
export type Delay = (typeof DELAYS)[number];
export const delayOf = (ms: number): Delay =>
  ms < 1_000
    ? "under 1 s"
    : ms < 3_000
      ? "1 to 3 s"
      : ms < 10_000
        ? "3 to 10 s"
        : "over 10 s";

// ---- The events ----

const yesOrNo = (value: unknown): value is boolean =>
  typeof value === "boolean";
const oneOf =
  <const T extends string>(all: readonly T[]) =>
  (value: unknown): value is T =>
    all.includes(value as T);
const someOf =
  <const T extends string>(all: readonly T[]) =>
  (value: unknown): value is readonly T[] =>
    Array.isArray(value) &&
    value.length <= all.length &&
    value.every((one) => all.includes(one));
const orNothing =
  <T>(check: (value: unknown) => value is T) =>
  (value: unknown): value is T | undefined =>
    value === undefined || check(value);

const EVENTS = {
  /** One for each visit, when it ends. */
  "messages visit": {
    opened_chat: yesOrNo,
    started_writing: yesOrNo,
    sent: yesOrNo,
    features: someOf(FEATURES),
    /** How many people the chats that were opened have. */
    chat_sizes: someOf(CHAT_SIZES),
    /** From handing a message over to the service having it. */
    usual_delivery: orNothing(oneOf(DELAYS)),
    slowest_delivery: orNothing(oneOf(DELAYS)),
  },
  "messages not sent": {
    reason: oneOf(Object.keys(NOT_SENT) as (keyof typeof NOT_SENT)[]),
  },
  "messages connection lost": {
    reason: oneOf(["dropped", "offline", "gave up", "paused"]),
  },
};
export type MeasuredEvent = keyof typeof EVENTS;
type Allowed<Check> = Check extends (value: unknown) => value is infer T
  ? T
  : never;
export type NotSent = keyof typeof NOT_SENT;
/** What each event says. */
export type Measured = {
  [E in MeasuredEvent]: {
    [P in keyof (typeof EVENTS)[E]]: Allowed<(typeof EVENTS)[E][P]>;
  };
};

/** Whether an event is sent for someone who turned "Record my visits" off. */
export const isFailure = (event: string) =>
  event === "messages not sent" || event === "messages connection lost";

export const isMeasured = (event: string): event is MeasuredEvent =>
  Object.hasOwn(EVENTS, event);

/** An event's own values and no others, or null when one isn't allowed. */
export function onlyMeasured(
  event: MeasuredEvent,
  values: Readonly<Record<string, unknown>>,
): Record<string, unknown> | null {
  const kept: Record<string, unknown> = {};
  for (const [name, allows] of Object.entries(EVENTS[event])) {
    const value = values[name];
    if (!allows(value)) return null;
    if (value !== undefined) kept[name] = value;
  }
  return kept;
}

// ---- Pushes ----

const PUSH_SERVICES: readonly [string, RegExp][] = [
  ["Google", /(^|\.)googleapis\.com$/],
  ["Apple", /(^|\.)push\.apple\.com$/],
  ["Mozilla", /(^|\.)mozilla\.com$/],
  ["Windows", /(^|\.)notify\.windows\.com$/],
];
/** Whose push service an address is, and nothing else of it. */
export function pushServiceOf(endpoint: string): string {
  const { hostname } = new URL(endpoint);
  return (
    PUSH_SERVICES.find(([, theirs]) => theirs.test(hostname))?.[0] ?? "Another"
  );
}
