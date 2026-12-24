// The words the Messages screens put together: a chat's name, a gray line, a
// time, and which parts of a message are addresses.

import type {
  ChatItem,
  ChatView,
  MessageView,
  PersonView,
  ShownLine,
} from "@/lib/messages/shapes";

/** Some words, and where they are in a text. */
export type Place = { from: number; words: string };

/** Where those words are once the text has changed, without any the change was in. */
export function moved(
  places: readonly Place[],
  before: string,
  after: string,
): Place[] {
  let same = 0;
  while (same < before.length && before[same] === after[same]) same += 1;
  return places.flatMap(({ from, words }) => {
    const now = from < same ? from : from + after.length - before.length;
    return before.startsWith(words, from) && after.startsWith(words, now)
      ? [{ from: now, words }]
      : [];
  });
}

export const firstName = (name: string) => name.split(" ")[0] ?? name;

/** A first name, or the full one when someone else in the chat has the same. */
export function shortName(name: string, others: readonly string[]): string {
  const first = firstName(name);
  return others.some((other) => other !== name && firstName(other) === first)
    ? name
    : first;
}

/** "Maya, Noah and Grace". */
function listed(names: readonly string[]): string {
  if (names.length < 2) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** "Maya, Noah, Grace and 12 others". */
export function some(names: readonly string[], total = names.length): string {
  if (total <= names.length && names.length <= 4) return listed(names);
  const shown = names.slice(0, 3);
  const rest = total - shown.length;
  return `${shown.join(", ")} and ${rest} ${rest === 1 ? "other" : "others"}`;
}

/** A chat's name: the one it was given, or the people in it besides this member. */
export function chatName(chat: ChatView): string {
  if (chat.name) return chat.name;
  if (chat.kind === "direct") return chat.first[0]?.name ?? "Former member";
  const names = chat.first.map((person) => person.name);
  const others = Math.max(chat.size - (chat.you.inChat ? 1 : 0), names.length);
  if (names.length === 0) return "Only you";
  const short = names.map((name) => shortName(name, names));
  return others > 4 ? some(short, others) : short.join(", ");
}

export const people = (count: number) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? "person" : "people"}`;

// ---- Times, in the chapter's time zone ----

const formats = new Map<string, Intl.DateTimeFormat>();
function format(
  at: number,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
): string {
  const key = timeZone + JSON.stringify(options);
  const known = formats.get(key);
  const made =
    known ?? new Intl.DateTimeFormat("en-US", { ...options, timeZone });
  if (!known) formats.set(key, made);
  // Some browsers put a narrow space before "PM".
  return made.format(at).replaceAll("\u202f", " ");
}

const DAY_MS = 24 * 60 * 60_000;
/** The calendar day there, as a number that goes up by one each day. */
function dayNumber(at: number, timeZone: string): number {
  const numbers = {
    year: "numeric",
    month: "numeric",
    day: "numeric",
  } as const;
  const [month, day, year] = format(at, timeZone, numbers)
    .split("/")
    .map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, day) / DAY_MS;
}
const daysAgo = (at: number, now: number, timeZone: string) =>
  dayNumber(now, timeZone) - dayNumber(at, timeZone);

export const clockTime = (at: number, timeZone: string) =>
  format(at, timeZone, { hour: "numeric", minute: "2-digit" });

/** "Mar 10". */
export const shortDate = (at: number, timeZone: string) =>
  format(at, timeZone, { month: "short", day: "numeric" });

/** In the list: "2:14 PM", "Yesterday", "Sat", "Mar 10". */
export function listTime(at: number, now: number, timeZone: string): string {
  const days = daysAgo(at, now, timeZone);
  if (days <= 0) return clockTime(at, timeZone);
  if (days === 1) return "Yesterday";
  return days < 7
    ? format(at, timeZone, { weekday: "short" })
    : shortDate(at, timeZone);
}

/** In a chat: "Today", "Yesterday", "Fri, Mar 12". */
export function dayName(at: number, now: number, timeZone: string): string {
  const days = daysAgo(at, now, timeZone);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  const year = { year: "numeric" } as const;
  const sameYear = format(at, timeZone, year) === format(now, timeZone, year);
  return format(at, timeZone, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(!sameYear && year),
  });
}

export const sameDay = (a: number, b: number, timeZone: string) =>
  dayNumber(a, timeZone) === dayNumber(b, timeZone);

/** When the day this moment is in began there. */
export function dayStart(at: number, timeZone: string): number {
  const [hours, minutes, seconds] = format(at, timeZone, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })
    .split(":")
    .map(Number) as [number, number, number];
  const since = ((hours * 60 + minutes) * 60 + seconds) * 1000;
  return Math.floor(at / 1000) * 1000 - since;
}

/** 8:00 in the morning of the next day there, also when the clocks change overnight. */
export function tomorrowMorning(now: number, timeZone: string): number {
  const HOUR = 60 * 60_000;
  // A day has 23 to 25 hours, so this is always in the next one.
  const tomorrow = dayStart(dayStart(now, timeZone) + 30 * HOUR, timeZone);
  const at = tomorrow + 8 * HOUR;
  const hour = format(at, timeZone, { hour: "2-digit", hourCycle: "h23" });
  return at + (8 - Number(hour)) * HOUR;
}

/** "4:20 PM", or "tomorrow at 8:00 AM". */
export function untilTime(at: number, now: number, timeZone: string): string {
  const time = clockTime(at, timeZone);
  const days = -daysAgo(at, now, timeZone);
  if (days <= 0) return time;
  if (days === 1) return `tomorrow at ${time}`;
  return `${dayAndTime(at, timeZone)}`;
}

/** "Tue, Mar 16 at 8:00 AM". */
export const dayAndTime = (at: number, timeZone: string) =>
  `${format(at, timeZone, { weekday: "short", month: "short", day: "numeric" })} at ${clockTime(at, timeZone)}`;

// ---- What happened ----

/** Someone's name in a gray line; "you" for the member looking. */
type NameOf = (memberId: string) => string;

const capital = (words: string) =>
  words.charAt(0).toLocaleUpperCase() + words.slice(1);

/**
 * A gray line: "Hannah Park added Aisha Mohammed". One about something done by
 * someone who `isHidden` says neither who did it nor what they wrote.
 */
export function lineSays(
  line: ShownLine,
  nameOf: NameOf,
  isHidden: (memberId: string) => boolean = () => false,
): string {
  const hidden = line.byMemberId !== undefined && isHidden(line.byMemberId);
  const by = line.byMemberId && !hidden ? nameOf(line.byMemberId) : null;
  /** What someone did, or how it reads when HQ did it. */
  const did = (what: string, alone: string) => (by ? `${by} ${what}` : alone);
  const whom = "memberIds" in line ? some(line.memberIds.map(nameOf)) : "";
  const are =
    "memberIds" in line &&
    (line.memberIds.length > 1 || nameOf(line.memberIds[0]!) === "you")
      ? "are"
      : "is";
  const was = are === "are" ? "were" : "was";
  const admin =
    "memberIds" in line && line.memberIds.length > 1
      ? "group admins"
      : "a group admin";
  const said = () => {
    switch (line.what) {
      case "joined":
        return `${whom} joined`;
      case "left":
        return `${whom} left`;
      case "added":
        return did(`added ${whom}`, `${whom} ${was} added`);
      case "removed":
        return did(`removed ${whom}`, `${whom} ${was} removed`);
      case "named":
        return line.value === null
          ? did("removed the group's name", "The group's name was removed")
          : did(
              `named the group ${line.value}`,
              hidden
                ? "The group's name was changed"
                : `The group was named ${line.value}`,
            );
      case "described":
        return did("changed the description", "The description was changed");
      case "photographed":
        return did("changed the photo", "The photo was changed");
      case "made-admin":
        return did(`made ${whom} ${admin}`, `${whom} ${are} now ${admin}`);
      case "stopped-admin":
        return `${whom} ${are} no longer ${admin}`;
      case "audience-added":
        return did(
          `added ${line.value} to this chat`,
          `${line.value} was added to this chat`,
        );
      case "audience-removed":
        return did(
          `took ${line.value} out of this chat`,
          `${line.value} was taken out of this chat`,
        );
      case "earlier-on":
        return did(
          "let new people see earlier messages",
          "New people see earlier messages",
        );
      case "earlier-off":
        return did(
          "stopped new people from seeing earlier messages",
          "New people don't see earlier messages",
        );
      case "pinned":
        return did("pinned a message", "A message was pinned");
      case "unpinned":
        return did("unpinned a message", "A message was unpinned");
      case "event": {
        if (line.day) {
          // One date of several.
          return {
            time: `The time changed for ${line.day}`,
            place: `The place changed for ${line.day}`,
            "time-and-place": `The time and place changed for ${line.day}`,
            cancelled: `${line.day} was cancelled`,
            "back-on": `${line.day} is back on`,
          }[line.value];
        }
        const [what, alone] = {
          time: ["changed the event's time", "The event's time changed"],
          place: ["changed the event's place", "The event's place changed"],
          "time-and-place": [
            "changed the event's time and place",
            "The event's time and place changed",
          ],
          cancelled: ["cancelled the event", "The event was cancelled"],
          "back-on": ["put the event back on", "The event is back on"],
        }[line.value] as [string, string];
        return did(what, alone);
      }
    }
  };
  return capital(said());
}

// ---- A message ----

/** What takes a deleted or removed message's place. */
export const goneSays = (gone: "deleted" | "removed", mine: boolean) =>
  gone === "removed"
    ? mine
      ? "This message was removed."
      : "Message removed"
    : mine
      ? "You deleted this message."
      : "Message deleted";

export const BLOCKED = "Message from someone you blocked";

export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** A poll on one line, wherever it isn't drawn whole. */
export const pollSays = (question: string) => `Poll: ${oneLine(question)}`;

/** A message on one line. `says` is what the parts call one without words. */
export function messageSays(
  message: MessageView,
  says: (message: MessageView) => string | null,
): string {
  if (message.gone === "removed") return "Message removed";
  if (message.gone === "deleted") return "Message deleted";
  if (message.hidden) return BLOCKED;
  return says(message) ?? oneLine(message.text);
}

/** The second line of a chat's row: "Maya: The deposit is paid." */
export function lastSays(
  chat: ChatView,
  me: string,
  nameOf: (memberId: string) => string,
  says: (message: MessageView) => string | null,
  isHidden: (memberId: string) => boolean = () => false,
): string {
  const last: ChatItem | null = chat.last;
  if (!last) return "No messages yet";
  if (last.kind === "line")
    return lineSays(
      last.line,
      (id) => (id === me ? "you" : nameOf(id)),
      isHidden,
    );
  const words = messageSays(last, says);
  if (last.from === me) return `You: ${words}`;
  if (chat.kind === "direct" || last.hidden) return words;
  const others = chat.first.map((person: PersonView) => person.name);
  return `${shortName(nameOf(last.from), others)}: ${words}`;
}

const ONE_EMOJI = [
  // One picture, a flag of two letters, or several joined, in any skin tone. The
  // flags of England, Scotland and Wales end in letters nobody sees.
  /(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*[\u{E0020}-\u{E007F}]*/u,
  // A key, such as 1️⃣.
  /[\d#*]\uFE0F?\u20E3/u,
]
  .map((one) => one.source)
  .join("|");
const ONE_TO_THREE = new RegExp(`^(?:(?:${ONE_EMOJI})\\s*){1,3}$`, "u");

/** One to three emoji and nothing else, which are drawn large. */
export const isOnlyEmoji = (text: string) => ONE_TO_THREE.test(text);

export type Piece = {
  text: string;
  href?: string;
  newTab?: true;
  /** Whom it names. */
  memberId?: string;
};

// A link is always a whole word: it starts at the beginning, or after an ordinary
// space, an opening bracket or a quote, and ends before one that closes, or before
// punctuation. Anything else beside an address could be part of a longer one:
// a letter of another alphabet, a hyphen or dot that isn't the usual one, or a
// space too thin to see. `\s` takes those spaces too, so they're named here.
const SPACE = String.raw` \t\n\r\u00a0\u3000`;
export const STARTS = String.raw`(?<=^|[${SPACE}(<\["'“‘«])`;
export const ENDS = String.raw`(?=$|[${SPACE}.,!?;:)>\]"'”’»…])(?!\.[^${SPACE})>\]"'”’».…])`;
// Characters that show nothing, or turn the text around them.
const UNSEEN = String.raw`\p{Cf}\p{Default_Ignorable_Code_Point}`;
const HOST = String.raw`(?:[A-Za-z0-9-]+\.)+`;
const EMAIL = String.raw`${STARTS}[\w.+-]+@${HOST}[A-Za-z]{2,}${ENDS}`;
// US numbers written with spaces, dots, dashes or parentheses. A run of digits
// alone could be anything.
const PHONE = String.raw`${STARTS}(?:\+?1[ .-]?)?(?:\(\d{3}\) ?|\d{3}[ .-])\d{3}[ .-]\d{4}${ENDS}`;
// With https://, any address; without, only endings nobody types by accident.
const SITE = String.raw`(?:[Hh]ttps?:\/\/${HOST}[A-Za-z]{2,}|${HOST}(?:gov|org|com|edu|net|us|be))(?::\d+)?`;
const REST = String.raw`[^\s<${UNSEEN}]*[^\s<${UNSEEN}.,!?;:)'"’”]`;
const PATH = String.raw`(?:\/(?:${REST})?|[?#]${REST})`;
const WEB = String.raw`${STARTS}${SITE}(?:${PATH}|${ENDS})`;
// No "i": with "u" it also takes letters that only look like a to z.
const ADDRESSES = new RegExp(`(${EMAIL})|(${PHONE})|(${WEB})`, "gu");

/** A message's words, with the names it mentions and its addresses apart. */
export function pieces(
  text: string,
  mentions: MessageView["mentions"] = [],
): Piece[] {
  const found: Piece[] = [];
  let from = 0;
  for (const { memberId, start, length } of mentions) {
    // In the part of a long message that's folded away.
    if (start + length > text.length) break;
    found.push(...withAddresses(text.slice(from, start)));
    from = start + length;
    found.push({ text: text.slice(start, from), memberId });
  }
  return [...found, ...withAddresses(text.slice(from))];
}

function withAddresses(text: string): Piece[] {
  const found: Piece[] = [];
  let from = 0;
  for (const match of text.matchAll(ADDRESSES)) {
    const [whole, email, phone] = match;
    if (match.index > from) found.push({ text: text.slice(from, match.index) });
    found.push(
      email
        ? { text: whole, href: `mailto:${whole}` }
        : phone
          ? { text: whole, href: `tel:${whole.replace(/[^\d+]/g, "")}` }
          : {
              text: whole,
              href: /^https?:/i.test(whole) ? whole : `https://${whole}`,
              newTab: true,
            },
    );
    from = match.index + whole.length;
  }
  if (from < text.length) found.push({ text: text.slice(from) });
  return found;
}

const FOLDS_FROM = 900;
/** The start of a long message, or null for one that shows whole. */
export function folded(text: string): string | null {
  if (text.length <= FOLDS_FROM) return null;
  // To the end of a word, unless it's one endless word.
  return `${text
    .slice(0, 800)
    .replace(/(\s)\S{0,60}$/, "$1")
    .trimEnd()}… `;
}
