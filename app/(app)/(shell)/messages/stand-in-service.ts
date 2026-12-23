import {
  callNamed,
  callPath,
  readAnswer,
  type CallBody,
  type CallName,
} from "@/lib/messages/contract";
import { loadStandIn } from "@/lib/messages/load-stand-in";
import type { ChatPerson } from "@/lib/messages/shapes";
import { signCall } from "@/lib/messages/sign";
import { now } from "@/server/clock";
import type { MessagesService, Person } from "./service";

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
  }: {
    me: Person;
    people: Person[];
    /** The chats it begins with, so the same people don't get a second one. */
    chatIds: readonly string[];
  },
): MessagesService {
  const everyone = [me, ...people];
  const keyOf = (memberIds: readonly string[]) => [...memberIds].sort().join();
  /** The chat each set of people has. */
  const started = new Map<string, string>();
  for (const id of chatIds) {
    const chat = standIn.held.chat(id);
    if (chat?.kind !== "direct" && chat?.kind !== "group") continue;
    const others = chat.people.filter(
      (p) => p.memberId !== me.id && (p.inChat || chat.kind === "direct"),
    );
    started.set(keyOf(others.map((p) => p.memberId)), id);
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
  return {
    me: me.id,
    connect: () => standIn.connect(me.id),
    people: async () => everyone,
    async startChat(memberIds, name) {
      const chosen = memberIds.map((id) => people.find((p) => p.id === id));
      if (chosen.some((person) => !person)) return { ok: false, words: null };
      const key = keyOf(memberIds);
      const there = started.get(key);
      if (there) return { ok: true, chatId: there, existing: true };
      const kind = memberIds.length === 1 ? "direct" : "group";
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
          settings: null,
          readOnly: null,
          people: [me, ...(chosen as Person[])].map((person): ChatPerson => ({
            memberId: person.id,
            name: person.name,
            isAdmin: kind === "group" && person === me,
            inChat: true,
            leftHow: null,
            gone: null,
            periods: [{ from, until: null }],
            lets: [],
          })),
        },
      };
      if (!(await ask("chat", chatId, body))) return { ok: false, words: null };
      started.set(key, chatId);
      return { ok: true, chatId, existing: false };
    },
    async report({ id: reportId, chatId, messageId }) {
      const body = { reportId, messageId, reporterId: me.id };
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
