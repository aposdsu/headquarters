import {
  callNamed,
  callPath,
  readAnswer,
  type CallBody,
  type CallName,
} from "@/lib/messages/contract";
import { loadStandIn } from "@/lib/messages/load-stand-in";
import type { ChatPerson, ChatState } from "@/lib/messages/shapes";
import { signCall } from "@/lib/messages/sign";
import { now } from "@/server/clock";
import type { Changed, MessagesService, Person } from "./service";
import { firstName } from "./words";

// The screens on the stand-in service, which has made-up members and chats. It
// only exists where the stand-in does, so never on the live site.

// Its types come from its one loader too, so nothing else imports it.
type Module = NonNullable<Awaited<ReturnType<typeof loadStandIn>>>;
type Options = NonNullable<Parameters<Module["createStandIn"]>[0]>;
export type StandIn = ReturnType<Module["createStandIn"]>;
export type MadeUp = NonNullable<Options["start"]>;

const ADDRESS = "https://messages.invalid";

export const madeUpPerson = (
  id: string,
  name: string,
  detail: string | null,
): Person => ({
  id,
  name,
  detail,
  photoUrl: null,
  initials: name
    .split(" ")
    .map((word) => word[0])
    .join(""),
});

/** A service on this stand-in, as one of its members. */
export function standInService(
  standIn: StandIn,
  secrets: Parameters<typeof signCall>[0],
  {
    me,
    people,
    chatIds,
    startsRefused,
  }: {
    me: Person;
    people: Person[];
    /** The chats it begins with, so the same people don't get a second one. */
    chatIds: readonly string[];
    /** Says why every new chat is refused, as HQ does past the hour's limit. */
    startsRefused?: string;
  },
): MessagesService {
  const everyone = [me, ...people];
  const keyOf = (memberIds: readonly string[]) => [...memberIds].sort().join();
  /** The one-to-one with each person, and every group. */
  const direct = new Map<string, string>();
  const groups = new Set<string>();
  for (const id of chatIds) {
    const chat = standIn.held.chat(id);
    if (chat?.kind === "group") groups.add(id);
    // A chat with only yourself in it is kept under your own id.
    const other =
      chat?.people.find((p) => p.memberId !== me.id) ?? chat?.people[0];
    if (chat?.kind === "direct" && other) direct.set(other.memberId, id);
  }
  /** The group with exactly this member and these others in it. */
  function groupWith(memberIds: readonly string[]): string | undefined {
    const key = keyOf([me.id, ...memberIds]);
    return [...groups].find((id) => {
      const here = standIn.held.chat(id)!.people.filter((p) => p.inChat);
      return keyOf(here.map((p) => p.memberId)) === key;
    });
  }

  /** One of HQ's signed calls, or null when it's refused. */
  async function ask<N extends CallName>(
    name: N,
    about: string,
    body: CallBody<N>,
  ) {
    const call = {
      method: callNamed(name).method,
      path: callPath(name, about),
      body: JSON.stringify(body),
    };
    const response = await standIn.fetch(ADDRESS + call.path, {
      method: call.method,
      body: call.body,
      headers: await signCall(secrets, call, now().getTime()),
    });
    const answer = response.ok && readAnswer(name, await response.text());
    return answer && answer.ok ? answer.value : null;
  }
  const reported = new Set<string>();

  /** Sends a chat's whole state, as HQ does. */
  const put = async (
    chatId: string,
    state: ChatState,
    lines: CallBody<"chat">["lines"],
  ) => (await ask("chat", chatId, { state, lines })) !== null;

  const blocks = (by: string, whom: string) =>
    standIn.held.member(by)?.blocked.includes(whom) ?? false;

  /** Blocks or unblocks someone, and closes or opens the chat with them. */
  async function setBlocked(memberId: string, on: boolean): Promise<Changed> {
    const mine = standIn.held.member(me.id);
    if (!mine || blocks(me.id, memberId) === on) return { ok: true };
    const others = mine.blocked.filter((id) => id !== memberId);
    const told = await ask("member", me.id, {
      ...mine,
      version: mine.version + 1,
      blocked: on ? [...others, memberId] : others,
    });
    const chatId = direct.get(memberId);
    const chat = chatId ? standIn.held.chat(chatId) : null;
    if (told !== null && chatId && chat) {
      const takesMessages =
        (standIn.held.member(memberId)?.mayUse ?? false) &&
        !blocks(me.id, memberId) &&
        !blocks(memberId, me.id);
      const state = { ...chat, version: chat.version + 1, takesMessages };
      await put(chatId, state, []);
    }
    return told !== null ? { ok: true } : { ok: false, words: null };
  }

  /** Why someone can't be chosen, in the words HQ uses, or null. */
  function cannotAdd(memberIds: readonly string[], toGroup: boolean) {
    const personOf = (id: string) => everyone.find((p) => p.id === id);
    const mine = memberIds.find((id) => blocks(me.id, id));
    if (mine) {
      const said = `You blocked ${firstName(personOf(mine)?.name ?? "them")}.`;
      return `${said} Unblock them to ${toGroup ? "add" : "message"} them.`;
    }
    const cannot = personOf(
      memberIds.find(
        (id) => !standIn.held.member(id)?.mayUse || blocks(id, me.id),
      ) ?? "",
    );
    if (!cannot) return null;
    return toGroup
      ? `${cannot.name} can't be added to this group.`
      : `${firstName(cannot.name)} can't get messages right now.`;
  }

  type Lines = CallBody<"chat">["lines"];
  type Line = Lines[number];
  type NewLine = Line extends infer L
    ? L extends Line
      ? Omit<L, "key" | "at" | "byMemberId"> & { byMemberId?: string }
      : never
    : never;

  /** Changes a group this member is in, with the same rules HQ has. */
  async function change(
    chatId: string,
    work: (chat: ChatState, at: number) => NewLine[],
  ): Promise<Changed> {
    const held = standIn.held.chat(chatId);
    if (!held?.people.some((p) => p.memberId === me.id && p.inChat))
      return { ok: false, words: null };
    const chat = structuredClone(held);
    chat.version += 1;
    const at = now().getTime();
    const lines = work(chat, at).map((line, i) => ({
      byMemberId: me.id,
      ...line,
      key: `${chatId}:${chat.version}:${i}`,
      at,
    })) as Lines;
    if (lines.length === 0) return { ok: true };
    return (await put(chatId, chat, lines))
      ? { ok: true }
      : { ok: false, words: null };
  }
  const goes = (
    chat: ChatState,
    memberId: string,
    how: "left" | "removed",
    at: number,
  ) => {
    const person = chat.people.find((p) => p.memberId === memberId)!;
    Object.assign(person, { inChat: false, isAdmin: false, leftHow: how });
    person.periods = person.periods.map((p) => ({
      ...p,
      until: p.until ?? at,
    }));
  };
  /** Whoever has been in longest, when no group admin would be left. */
  const nextAdmin = (chat: ChatState, without: string) => {
    const others = chat.people.filter(
      (p) => p.inChat && p.memberId !== without,
    );
    if (others.some((p) => p.isAdmin)) return null;
    const since = (p: ChatPerson) => p.periods.at(-1)?.from ?? 0;
    return others.sort((a, b) => since(a) - since(b))[0] ?? null;
  };

  return {
    me: me.id,
    connect: () => standIn.connect(me.id),
    people: async () => everyone,
    async startChat(memberIds, name) {
      if (startsRefused) return { ok: false, words: startsRefused };
      const chosen = memberIds.map((id) => everyone.find((p) => p.id === id));
      if (chosen.some((person) => !person)) return { ok: false, words: null };
      const there =
        memberIds.length === 1
          ? direct.get(memberIds[0]!)
          : groupWith(memberIds);
      if (there) return { ok: true, chatId: there, existing: true };
      const yourself = memberIds.length === 1 && memberIds[0] === me.id;
      const kind = memberIds.length === 1 ? "direct" : "group";
      const words = yourself ? null : cannotAdd(memberIds, kind === "group");
      if (words) return { ok: false, words };
      const chatId = crypto.randomUUID();
      const from = now().getTime();
      const body: CallBody<"chat"> = {
        lines: [],
        state: {
          version: 1,
          kind,
          name: (kind === "group" && name) || null,
          description: null,
          photo: null,
          takesMessages: true,
          everyone: false,
          event: null,
          // The others are told of it once someone writes.
          startedBy: me.id,
          settings: null,
          readOnly: null,
          people: (yourself ? [me] : [me, ...(chosen as Person[])]).map(
            (person): ChatPerson => ({
              memberId: person.id,
              name: person.name,
              isAdmin: kind === "group" && person === me,
              inChat: true,
              leftHow: null,
              gone: null,
              periods: [{ from, until: null }],
              lets: [],
            }),
          ),
        },
      };
      if (!(await put(chatId, body.state, body.lines)))
        return { ok: false, words: null };
      if (kind === "direct") direct.set(memberIds[0]!, chatId);
      else groups.add(chatId);
      return { ok: true, chatId, existing: false };
    },
    block: (memberId) => setBlocked(memberId, true),
    unblock: (memberId) => setBlocked(memberId, false),
    async addPeople(chatId, memberIds) {
      const words = cannotAdd(memberIds, true);
      if (words) return { ok: false, words };
      const here = standIn.held.chat(chatId)?.people.filter((p) => p.inChat);
      const all = new Set([
        ...(here ?? []).map((p) => p.memberId),
        ...memberIds,
      ]);
      all.delete(me.id);
      const same = groupWith([...all]);
      if (same && same !== chatId)
        return { ok: false, words: null, existing: same };
      return change(chatId, (chat, at) => {
        const adding = memberIds.filter(
          (id) => !chat.people.some((p) => p.memberId === id && p.inChat),
        );
        for (const id of adding) {
          const was = chat.people.find((p) => p.memberId === id);
          const back = { from: at, until: null };
          if (was) {
            Object.assign(was, { inChat: true, leftHow: null });
            was.periods.push(back);
          } else {
            chat.people.push({
              memberId: id,
              name: standIn.held.member(id)!.name,
              isAdmin: false,
              inChat: true,
              leftHow: null,
              gone: null,
              periods: [back],
              lets: [],
            });
          }
        }
        return adding.length > 0 ? [{ what: "added", memberIds: adding }] : [];
      });
    },
    removePerson: (chatId, memberId) =>
      change(chatId, (chat, at) => {
        goes(chat, memberId, "removed", at);
        return [{ what: "removed", memberIds: [memberId] }];
      }),
    async nextAdmin(chatId) {
      const chat = standIn.held.chat(chatId);
      return (chat && nextAdmin(chat, me.id)?.memberId) ?? null;
    },
    leaveGroup: (chatId) =>
      change(chatId, (chat, at) => {
        const next = nextAdmin(chat, me.id);
        goes(chat, me.id, "left", at);
        if (next) next.isAdmin = true;
        return [
          { what: "left", memberIds: [me.id] },
          ...(next
            ? [
                {
                  what: "made-admin" as const,
                  memberIds: [next.memberId],
                  byMemberId: undefined,
                },
              ]
            : []),
        ];
      }),
    setAdmin: (chatId, memberId, isAdmin) =>
      change(chatId, (chat) => {
        chat.people.find((p) => p.memberId === memberId)!.isAdmin = isAdmin;
        return [
          {
            what: isAdmin ? "made-admin" : "stopped-admin",
            memberIds: [memberId],
          },
        ];
      }),
    saveDetails: (chatId, details) =>
      change(chatId, (chat) => {
        const { name = chat.name, description = chat.description } = details;
        const lines: NewLine[] = [];
        if (name !== chat.name) lines.push({ what: "named", value: name });
        if (description !== chat.description) lines.push({ what: "described" });
        Object.assign(chat, { name, description });
        return lines;
      }),
    async report({ id: reportId, chatId, messageId }) {
      const body = { reportId, messageId, reporterId: me.id, photoId: null };
      const copy = await ask("report", chatId, body);
      if (copy?.found && messageId) reported.add(messageId);
      return copy?.found ?? false;
    },
    reported: async () => [...reported],
  };
}

/** Messages with the stand-in's own made-up chats, or null on the live site. */
export async function loadMadeUp(): Promise<MessagesService | null> {
  const made = await loadStandIn();
  if (!made) return null;
  const standIn = made.createStandIn();
  const [me, ...people] = Object.values(made.MEMBERS).map((id) =>
    madeUpPerson(id, standIn.held.member(id)!.name, "Active"),
  );
  return standInService(standIn, made.STAND_IN_SECRETS, {
    me: me!,
    people,
    chatIds: Object.values(made.CHATS),
  });
}
