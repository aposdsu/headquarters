// What a chat, a member, a message and a gray line look like, wherever they
// travel: between the browser, HQ and the messages service. contract.ts and the
// files in parts/ build every command, event and call from these.
//
// Everything here is imported by all three, so it uses nothing but zod and
// relative imports. No schema has a default or changes what it reads, and none
// has keys chosen by whoever sent it, so a reason for refusing never repeats
// what was sent.

import { z } from "zod";

/** An id HQ or a browser made: a UUID in lowercase. */
export const id = z.guid().lowercase();
/** A moment, in milliseconds since 1970. */
export const at = z.int().nonnegative();
/** Goes up with every change; whoever keeps a state ignores an older one. */
export const version = z.int().nonnegative();
/** A message's id, or a gray line's key. */
export const messageId = z.string().min(1).max(200);

export const LIMITS = {
  /** Characters in a message. */
  text: 2_000,
  pollQuestion: 200,
  pollOption: 80,
  pollOptions: 10,
  files: 10,
  /** Photos and files a member can send in a day. */
  filesADay: 30,
  /** Bytes in a photo once it's made smaller, in its small copy, and in a file. */
  photoBytes: 5 * 1024 * 1024,
  smallPhotoBytes: 1024 * 1024,
  fileBytes: 10 * 1024 * 1024,
  mentions: 10,
  chatName: 60,
  chatDescription: 140,
  /** Bytes in one thing sent over the connection. */
  commandBytes: 16 * 1024,
  chatsAtATime: 30,
  messagesAtATime: 50,
  pinnedChats: 5,
  /** A message can be edited for this long. */
  editMs: 5 * 60_000,
  /** An ended poll can be opened again for this long, which is time for an undo. */
  reopenPollMs: 5 * 60_000,
  /** The most people a group has before only its group admins pin and edit, and "Seen" stops. */
  smallGroup: 20,
  /** People in any chat. */
  people: 500,
  /** Members named in one call from HQ. */
  membersInACall: 40,
  /** Chats marked read or unread at once: about as many as `commandBytes` holds. */
  chatsMarked: 400,
} as const;

// ---- Who may do what ----

export const THINGS = [
  "write",
  "react",
  "add",
  "pin",
  "remove",
  "edit",
] as const;
export const thing = z.enum(THINGS);
export type Thing = z.infer<typeof thing>;

export const chatKind = z.enum(["direct", "group", "event", "chapter"]);
export type ChatKind = z.infer<typeof chatKind>;

/** Who one of a chapter chat's settings lets: "some" is group admins and some people. */
export const whoMay = z.enum(["everyone", "admins", "some"]);

/** A chapter chat's own setting for each thing. */
export const chapterSettings = z.object({
  write: whoMay,
  react: whoMay,
  add: whoMay,
  pin: whoMay,
  remove: whoMay,
  edit: whoMay,
});
export type ChapterSettings = z.infer<typeof chapterSettings>;

// ---- A chat's state, from HQ ----

/** The event a chat belongs to, or the series when one chat is for all its dates. */
export const chatEvent = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("event"), id }),
  z.object({ kind: z.literal("series"), id }),
]);

/** Set while a chat can only be read: until when, and why. */
export const readOnly = z.object({
  until: at,
  why: z.enum(["group-deleted", "deleted"]),
});

/**
 * A stretch of time someone was in a chat: from `from`, up to but not including
 * `until`, which is null while it lasts. `mayRead` compares a moment with them.
 */
export const period = z.object({ from: at, until: at.nullable() });

/** Why someone can't be written to for good, which their old chats say. */
export const gone = z.enum(["left-chapter", "account-deleted"]);

/**
 * How someone went out of a chat: by leaving, by being removed, by cancelling
 * their sign-up to its event, or because a chapter chat no longer reaches them.
 * Leaving takes the chat off their list; the others can still read what they had.
 */
export const leftHow = z.enum(["left", "removed", "cancelled", "followed"]);

const name = z.string().max(500);

export const chatPerson = z.object({
  memberId: id,
  name,
  /** A group admin; in an event's chat, its organiser or a chair. */
  isAdmin: z.boolean(),
  /** Whether they're in the chat now. */
  inChat: z.boolean(),
  /** Null while they're in it. */
  leftHow: leftHow.nullable(),
  gone: gone.nullable(),
  /** The only times they can read messages from. */
  periods: z.array(period).max(1_000),
  /** What a chapter chat's settings let them do; empty in every other kind. */
  lets: z.array(thing).max(THINGS.length),
});
export type ChatPerson = z.infer<typeof chatPerson>;

/**
 * Everything about a chat but its messages. HQ always sends the whole of it.
 *
 * A one-to-one or a group that nobody has ever written in is known only to
 * whoever started it: for the others it isn't in "list", and nothing about it is
 * sent by itself. They can open it and write in it, because two people can start
 * the same chat at once. The first message brings it to everyone, for good: each
 * of the others gets "changed" with the whole chat, and then the message. For
 * someone who's out of one, it's listed only if they started it or there's a
 * message in it they can read.
 */
export const chatState = z
  .object({
    version,
    kind: chatKind,
    name: z.string().max(LIMITS.chatName).nullable(),
    description: z.string().max(LIMITS.chatDescription).nullable(),
    /** The photo's file id. */
    photo: id.nullable(),
    /** False when a one-to-one's other person can't get messages, for any reason. */
    takesMessages: z.boolean(),
    /** The whole chapter's chat. */
    everyone: z.boolean(),
    event: chatEvent.nullable(),
    /** Who started it; left out when HQ no longer knows. */
    startedBy: id.optional(),
    /** A chapter chat's own settings; null in every other kind. */
    settings: chapterSettings.nullable(),
    readOnly: readOnly.nullable(),
    /** Everyone who is or was in it. */
    people: z.array(chatPerson).max(10_000),
  })
  .superRefine((chat, ctx) => {
    const wrong = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if ((chat.kind === "chapter") !== (chat.settings !== null))
      wrong("settings", "a chapter chat has settings and no other kind does");
    if (chat.everyone && chat.kind !== "chapter")
      wrong("everyone", "only a chapter chat can be the whole chapter's");
    if (chat.event && chat.kind !== "event")
      wrong("event", "only an event chat has an event");
    if (new Set(chat.people.map((p) => p.memberId)).size !== chat.people.length)
      wrong("people", "each person is listed once");
  });
export type ChatState = z.infer<typeof chatState>;

// ---- Gray lines ----

const lineBase = {
  /** Names the change, so a line sent twice is saved once. */
  key: messageId,
  at,
  /** Who did it; left out when HQ made the change itself. */
  byMemberId: id.optional(),
};
const memberIds = z.array(id).min(1).max(LIMITS.people);
const words = z.string().min(1).max(500);

const hqLines = [
  z.object({ ...lineBase, what: z.literal("joined"), memberIds }),
  z.object({ ...lineBase, what: z.literal("left"), memberIds }),
  z.object({ ...lineBase, what: z.literal("added"), memberIds }),
  z.object({ ...lineBase, what: z.literal("removed"), memberIds }),
  /** `value` is the new name, or null once it has none. */
  z.object({ ...lineBase, what: z.literal("named"), value: words.nullable() }),
  z.object({ ...lineBase, what: z.literal("described") }),
  z.object({ ...lineBase, what: z.literal("photographed") }),
  z.object({ ...lineBase, what: z.literal("made-admin"), memberIds }),
  z.object({ ...lineBase, what: z.literal("stopped-admin"), memberIds }),
  /** Who a chapter chat is for: `value` names what was added or taken out. */
  z.object({ ...lineBase, what: z.literal("audience-added"), value: words }),
  z.object({ ...lineBase, what: z.literal("audience-removed"), value: words }),
  z.object({ ...lineBase, what: z.literal("earlier-on") }),
  z.object({ ...lineBase, what: z.literal("earlier-off") }),
  z.object({
    ...lineBase,
    what: z.literal("event"),
    value: z.enum(["time", "place", "time-and-place", "cancelled", "back-on"]),
    /** Which date, such as "Sat, Mar 20", in a chat for several when it's only one of them. */
    day: words.optional(),
  }),
] as const;

/** A line HQ sends beside a chat's state. */
export const line = z.discriminatedUnion("what", hqLines);
export type Line = z.infer<typeof line>;

/** Any line a chat can show: HQ's, and those the service makes itself. */
export const shownLine = z.discriminatedUnion("what", [
  ...hqLines,
  z.object({ ...lineBase, what: z.literal("pinned") }),
  z.object({ ...lineBase, what: z.literal("unpinned") }),
]);
export type ShownLine = z.infer<typeof shownLine>;

// ---- A member's state and the service's settings, from HQ ----

/** One browser that gets pushes: what's needed to reach it. */
export const device = z.object({
  endpoint: z.url().max(2_000),
  p256dh: z.string().min(1).max(500),
  auth: z.string().min(1).max(500),
});

export const memberState = z.object({
  version,
  name,
  /** The feature is on for them and they can sign in. */
  mayUse: z.boolean(),
  /** False while their sending is turned off. */
  maySend: z.boolean(),
  showSeen: z.boolean(),
  showOnline: z.boolean(),
  /** The members they blocked. */
  blocked: z.array(id).max(10_000),
  devices: z.array(device).max(100),
  /** Whether they want a push when someone messages them. */
  push: z.boolean(),
});
export type MemberState = z.infer<typeof memberState>;

export const serviceSettings = z.object({
  version,
  appUrl: z.url().max(500).optional(),
  appName: z.string().min(1).max(200).optional(),
  /** Lets the service past a preview's sign-in when it calls the app back. */
  appBypass: z.string().min(1).max(200).optional(),
  /** The most room photos and files may take. */
  spaceBytes: z.int().nonnegative().optional(),
  posthog: z
    .object({ token: z.string().min(1).max(200), address: z.url().max(500) })
    .optional(),
});
export type ServiceSettings = z.infer<typeof serviceSettings>;

// ---- What a message holds ----

/** Where in the text a member is named. */
export const mention = z.object({
  memberId: id,
  start: z.int().nonnegative().max(LIMITS.text),
  length: z.int().positive().max(LIMITS.text),
});
export const mentions = z.array(mention).max(LIMITS.mentions);
/**
 * The ones a message is sent or edited with. The service keeps those it allows,
 * and the rest are only words, so having too many refuses nothing.
 */
export const askedMentions = z.array(mention).max(LIMITS.text);

export const PHOTO_TYPES = ["image/webp", "image/jpeg"] as const;
export const DOCUMENT_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
] as const;
export const fileType = z.enum([...PHOTO_TYPES, ...DOCUMENT_TYPES]);
/** What the service may keep: a page's own picture, for a link's card, can be a PNG. */
export const keptType = z.enum([...fileType.options, "image/png"]);
export const fileName = z.string().min(1).max(255);
const address = z.string().max(4_000);

/**
 * Signed addresses that show a file for a while: paths on the service's own
 * address, the same for everyone until they end.
 */
export const fileAddresses = z.object({
  full: address,
  /** A photo's small copy. */
  small: address.nullable(),
  /** Saves it to the device in place of opening it. */
  download: address,
  until: at,
});

export const fileView = z.object({
  id,
  kind: z.enum(["photo", "file"]),
  name: fileName,
  type: fileType,
  size: z.int().nonnegative(),
  width: z.int().positive().nullable(),
  height: z.int().positive().nullable(),
  /** Null once the file is no longer available. */
  addresses: fileAddresses.nullable(),
});
export type FileView = z.infer<typeof fileView>;

/** A link's card, made only from what the service read itself. */
export const linkCard = z.object({
  kind: z.literal("link"),
  address,
  site: z.string().max(500),
  title: z.string().max(500),
  video: z.boolean(),
  picture: z
    .object({
      width: z.int().positive(),
      height: z.int().positive(),
      address,
      until: at,
    })
    .nullable(),
});
/** An event's card holds only which event: HQ says what each member may see of it. */
export const eventCard = z.object({ kind: z.literal("event"), eventId: id });
export const card = z.discriminatedUnion("kind", [linkCard, eventCard]);

/** A poll; the question is the message's text. */
export const pollView = z.object({
  options: z
    .array(z.object({ text: z.string(), votes: z.int().nonnegative() }))
    .max(LIMITS.pollOptions),
  many: z.boolean(),
  /** How many people voted. */
  voters: z.int().nonnegative(),
  /** The options this member chose, by position. */
  yours: z.array(z.int().nonnegative()).max(LIMITS.pollOptions),
  endedAt: at.nullable(),
});

export const reactionView = z.object({
  emoji: z.string().min(1).max(100),
  memberIds: z.array(id),
});

/** What a member may be shown of a message that another one quotes or a chat pins. */
export const quote = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("shown"),
    messageId,
    from: id,
    at,
    text: z.string(),
    /** What it holds besides words, for one with none. */
    holds: z.object({
      photos: z.int().nonnegative(),
      /** The first file's name. */
      file: z.string().nullable(),
      poll: z.boolean(),
      eventId: id.nullable(),
      /** The page's title, when its words are only a link that has a card. */
      link: z.string().max(500).optional(),
    }),
  }),
  z.object({
    state: z.enum(["deleted", "removed", "blocked", "earlier"]),
    messageId,
  }),
]);
export type Quote = z.infer<typeof quote>;

export const messageView = z.object({
  kind: z.literal("message"),
  id: messageId,
  chatId: id,
  /** Its place in the chat. Only for order: everything names a message by its id. */
  n: z.int().positive(),
  at,
  from: id,
  /** Empty once it's deleted or removed. */
  text: z.string(),
  gone: z.enum(["deleted", "removed"]).nullable(),
  editedAt: at.nullable(),
  /** Written by someone this member blocked, so the screen keeps it out of sight. */
  hidden: z.boolean(),
  silent: z.boolean(),
  replyTo: quote.nullable(),
  mentions,
  files: z.array(fileView).max(LIMITS.files),
  card: card.nullable(),
  poll: pollView.nullable(),
  reactions: z.array(reactionView),
});
export type MessageView = z.infer<typeof messageView>;

export const lineView = z.object({
  kind: z.literal("line"),
  /** The line's key. */
  id: messageId,
  chatId: id,
  n: z.int().positive(),
  at,
  line: shownLine,
});

/** One row of a chat: a message, or a gray line that says what happened. */
export const chatItem = z.discriminatedUnion("kind", [messageView, lineView]);
export type ChatItem = z.infer<typeof chatItem>;

// ---- A chat as one member sees it ----

/** Someone in a chat, as its other people see them. */
export const personView = z.object({
  memberId: id,
  name,
  isAdmin: z.boolean(),
  gone: gone.nullable(),
});
export type PersonView = z.infer<typeof personView>;

/** Not muted, a moment it ends, or for good. */
export const mutedUntil = z.union([at, z.literal("for-good")]).nullable();

/** A member's own place in a chat, with what `may` needs to know about them. */
export const place = z.object({
  inChat: z.boolean(),
  leftHow: leftHow.nullable(),
  isAdmin: z.boolean(),
  maySend: z.boolean(),
  lets: z.array(thing),
  /** New messages they haven't read. */
  unread: z.int().nonnegative(),
  markedUnread: z.boolean(),
  /** Who mentioned them in an unread message. */
  mentionedBy: id.nullable(),
  /** Which message that is: the first unread one that told them. */
  mentionedIn: messageId.nullable().optional(),
  mutedUntil,
  /** Whether a mention still notifies them while it's muted. */
  mentionsThrough: z.boolean(),
  pinnedAt: at.nullable(),
  archived: z.boolean(),
  /** They deleted it for themselves and nobody has written since: it's off their list. */
  deleted: z.boolean().optional(),
});

/**
 * One chat as it's listed and opened. `may` takes it, and its `you`, as they are.
 * Someone who's out of it gets it as it was when they went: never a later name,
 * description, photo, person or number of people.
 */
export const chatView = z.object({
  chatId: id,
  kind: chatKind,
  name: z.string().nullable(),
  description: z.string().nullable(),
  /** `address` is a path on the service's own address, as a file's are. */
  photo: z.object({ fileId: id, address, until: at }).nullable(),
  everyone: z.boolean(),
  event: chatEvent.nullable(),
  settings: chapterSettings.nullable(),
  readOnly: readOnly.nullable(),
  takesMessages: z.boolean(),
  /** How many people are in it now. */
  size: z.int().nonnegative(),
  /** The first few people besides this member, for its photo and a name nobody gave it. */
  first: z.array(personView).max(4),
  you: place,
  last: chatItem.nullable(),
  /** When its latest message was sent, which orders the list. */
  movedAt: at,
  pinned: quote.nullable(),
});
export type ChatView = z.infer<typeof chatView>;
