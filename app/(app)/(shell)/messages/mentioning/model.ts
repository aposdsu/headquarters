import { mentionsKept } from "@/lib/messages/mentions";
import type { MessageView, PersonView } from "@/lib/messages/shapes";
import type { State } from "../model";

// Who a message mentions, from its words: an "@" and someone's whole name. Read
// when it's sent, so a draft that's kept, changed or brought back needs nothing
// beside its text. It draws nothing.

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
  mentions.map(({ memberId, start, length }) => ({
    memberId,
    name: text.slice(start + 1, start + length),
  }));

// ---- What's kept ----

const KEPT = "mentions";
/** Who was picked last for each name, by chat. */
type Picked = Readonly<Record<string, Readonly<Record<string, string>>>>;

const pickedIn = (state: State): Picked =>
  (state.kept[KEPT] as Picked | undefined) ?? {};

/** What `model.keep` takes once this person is picked. */
export const withPicked = (
  state: State,
  chatId: string,
  { memberId, name }: Named,
): [name: string, value: Picked] => {
  const picked = pickedIn(state);
  return [
    KEPT,
    { ...picked, [chatId]: { ...picked[chatId], [name]: memberId } },
  ];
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
    pickedIn(state)[chatId],
  );
}
