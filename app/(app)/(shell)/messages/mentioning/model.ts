import type { MessagesEvent } from "@/lib/messages/contract";
import { mentionsKept, wordsOf } from "@/lib/messages/mentions";
import type { MessageView, PersonView } from "@/lib/messages/shapes";
import type { State } from "../model";
import type { Place } from "../words";

// Who a message mentions, from its words: an "@" and someone's whole name. Read
// when it's sent, so a draft that's kept, changed or brought back needs nothing
// beside its text but whom was picked, for a name two people have. It draws
// nothing.

type Mention = MessageView["mentions"][number];
type Named = Pick<PersonView, "memberId" | "name">;

/** An "@" that begins a name, and not one inside an email address. */
const AT = String.raw`(?<![\p{L}\p{N}_])@`;
const TYPING = new RegExp(`${AT}([^\\s@][^@\\n]{0,59})?$`, "u");

/** What's typed of a name where the cursor is, and where its "@" is. */
export function typingAt(
  text: string,
  caret: number,
): { from: number; words: string } | null {
  const found = TYPING.exec(text.slice(0, caret));
  return found && { from: found.index, words: found[1] ?? "" };
}

/** Letters as they're looked for: "nunez" finds "Núñez". */
const plain = (words: string) =>
  words.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** The people whose name has these words in it: those it begins with first. */
export function matching<P extends Named>(
  people: readonly P[],
  words: string,
): P[] {
  const wanted = plain(words);
  const rank = (name: string) => {
    if (name.startsWith(wanted)) return 0;
    if (name.includes(` ${wanted}`)) return 1;
    return name.includes(wanted) ? 2 : 3;
  };
  return people
    .map((person) => ({ person, order: rank(plain(person.name)) }))
    .filter(({ order }) => order < 3)
    .sort(
      (a, b) => a.order - b.order || a.person.name.localeCompare(b.person.name),
    )
    .map(({ person }) => person);
}

/** Everyone these words mention. Of two people with one name, the one picked. */
export function mentionsIn(
  text: string,
  people: readonly Named[],
  picked: Readonly<Record<string, string>> = {},
): Mention[] {
  const found = [...text.matchAll(new RegExp(AT, "gu"))].flatMap(
    ({ index }) => {
      const rest = text.slice(index + 1);
      const named = people.filter(
        ({ name }) =>
          name !== "" &&
          rest.startsWith(name) &&
          !/^[\p{L}\p{N}]/u.test(rest.slice(name.length)),
      );
      // "Jo Ann Lee" and not "Jo Ann".
      const length = Math.max(...named.map(({ name }) => name.length));
      const same = named.filter(({ name }) => name.length === length);
      const one =
        same.find(({ memberId, name }) => picked[name] === memberId) ?? same[0];
      return one
        ? [{ memberId: one.memberId, start: index, length: length + 1 }]
        : [];
    },
  );
  return mentionsKept(text, found, () => true);
}

/** Those a message had, under the names it was written with. */
const namedIn = ({ text, mentions }: MessageView): Named[] =>
  mentions.map((one) => ({
    memberId: one.memberId,
    name: wordsOf(text, one),
  }));

/** Whether something that arrived says a message doesn't mention them any more. */
export const dropsMention = (
  event: MessagesEvent,
  messageId: string,
  memberId: string,
): boolean =>
  event.type === "changed" &&
  event.messages.some(
    ({ id, mentions }) =>
      id === messageId && !mentions.some((one) => one.memberId === memberId),
  );

// ---- In a chat ----

/** Where the names picked in a chat's draft are in it. */
export const pickedPlaces = (state: State, chatId: string): Place[] => {
  const draft = state.drafts[chatId] ?? "";
  const named = Object.entries(state.picked[chatId] ?? {}).map(
    ([name, memberId]) => ({ name, memberId }),
  );
  return mentionsIn(draft, named).map(({ start, length }) => ({
    from: start,
    words: draft.slice(start, start + length),
  }));
};

/** The people someone can mention in a chat: nobody in a one-to-one. */
export const mentionable = (state: State, chatId: string): PersonView[] =>
  state.chats[chatId]?.kind === "direct"
    ? []
    : (state.rooms[chatId]?.people ?? []).filter(
        ({ memberId, gone }) =>
          gone === null && memberId !== state.you?.memberId,
      );

/** Whom these words mention in a chat, or in a message of it that's edited. */
export function mentionsFor(
  state: State,
  chatId: string,
  text: string,
  editing?: string,
): Mention[] {
  const before = state.rooms[chatId]?.items.find((one) => one.id === editing);
  const had = before?.kind === "message" ? namedIn(before) : [];
  return mentionsIn(
    text,
    [...had, ...mentionable(state, chatId)],
    state.picked[chatId],
  );
}
