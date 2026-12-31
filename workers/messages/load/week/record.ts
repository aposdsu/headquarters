// The rehearsal's own record of the chapter: who was in which chat when, who
// blocked whom, what was saved and how far each member has read. It plays HQ,
// so the service hears all of it from here. What everyone should see at the end
// is worked out from this, with none of the service's own rules or answers but
// the number and the time it gave each message.

import type {
  ChatPerson,
  ChatState,
  Line,
} from "../../../../lib/messages/contract.ts";
import { CHAPTER_START } from "../../../../lib/messages/may.ts";
import type { Person } from "../people.ts";
import type { Service } from "../service.ts";
import type { Saved, Unread } from "./judge.ts";

type Kind = ChatState["kind"];
type Went = "left" | "removed" | "cancelled" | "followed";

/** Someone in a chat, from when until when. */
type Stay = { from: number; until: number | null };
type Seat = {
  who: Person;
  /** When they came and went, as HQ keeps it. */
  stays: Stay[];
  went: Went | null;
  isAdmin: boolean;
  /** The number of the newest message they've read. */
  readTo: number;
};
type Chat = {
  id: string;
  kind: Kind;
  everyone: boolean;
  name: string | null;
  startedBy: string;
  version: number;
  startedAt: number;
  /** Someone who comes into it gets all that was said before. */
  showsAll: boolean;
  seats: Map<string, Seat>;
};
type Member = {
  who: Person;
  version: number;
  blocked: Set<string>;
  isDeleted: boolean;
  /** HQ lets them use Messages. */
  mayUse: boolean;
};
type Message = {
  id: string;
  chatId: string;
  by: string;
  n: number;
  at: number;
};

export class ChapterRecord {
  private readonly members = new Map<string, Member>();
  private readonly chats = new Map<string, Chat>();
  private readonly messages = new Map<string, Message>();
  private readonly service: Service;

  constructor(service: Service) {
    this.service = service;
  }

  // ---- What HQ does ----

  async join(who: Person): Promise<void> {
    this.members.set(who.memberId, {
      who,
      version: 0,
      blocked: new Set(),
      isDeleted: false,
      mayUse: true,
    });
    await this.tellMember(who.memberId);
  }

  async start(
    kind: Kind,
    people: readonly Person[],
    { everyone = false, name = null as string | null } = {},
  ): Promise<string> {
    const id = crypto.randomUUID();
    const from = this.service.now();
    this.chats.set(id, {
      id,
      kind,
      everyone,
      name: name ?? (kind === "direct" ? null : `Made Up ${kind}`),
      startedBy: people[0]!.memberId,
      version: 0,
      startedAt: from,
      showsAll: kind === "event",
      seats: new Map(
        people.map((who, i) => [
          who.memberId,
          {
            who,
            stays: [{ from, until: null }],
            went: null,
            isAdmin: i === 0 && kind !== "direct",
            readTo: 0,
          },
        ]),
      ),
    });
    await this.tellChat(id);
    return id;
  }

  /** Someone comes into a chat, for the first time or again. */
  async add(chatId: string, who: Person): Promise<void> {
    const chat = this.chat(chatId);
    const from = chat.showsAll ? chat.startedAt : this.service.now();
    const before = chat.seats.get(who.memberId);
    chat.seats.set(who.memberId, {
      who,
      // Back in a chat that shows everything, their time away counts too.
      stays:
        before && !chat.showsAll
          ? [...before.stays, { from, until: null }]
          : [{ from, until: null }],
      went: null,
      isAdmin: false,
      readTo: before?.readTo ?? 0,
    });
    await this.tellChat(chatId, [this.line("added", [who.memberId])]);
  }

  async take(chatId: string, memberId: string, went: Went): Promise<void> {
    const seat = this.chat(chatId).seats.get(memberId)!;
    seat.stays.at(-1)!.until = this.service.now();
    seat.went = went;
    await this.tellChat(chatId, [
      this.line(went === "left" ? "left" : "removed", [memberId]),
    ]);
  }

  async block(memberId: string, other: string): Promise<void> {
    this.member(memberId).blocked.add(other);
    await this.tellMember(memberId);
    await this.tellBetween(memberId, other);
  }

  async unblock(memberId: string, other: string): Promise<void> {
    this.member(memberId).blocked.delete(other);
    await this.tellMember(memberId);
    await this.tellBetween(memberId, other);
  }

  /** Messages is turned off for someone. Nobody is told why. */
  async turnOff(memberId: string): Promise<void> {
    this.member(memberId).mayUse = false;
    await this.tellMember(memberId);
    for (const chat of this.chats.values())
      if (chat.kind === "direct" && chat.seats.has(memberId))
        await this.tellChat(chat.id);
  }

  /** The account goes: they're out of every chat and can't get in. */
  async deleteAccount(memberId: string): Promise<void> {
    this.member(memberId).isDeleted = true;
    await this.tellMember(memberId);
    for (const chat of this.chats.values()) {
      const seat = chat.seats.get(memberId);
      if (!seat) continue;
      if (seat.went === null) {
        seat.stays.at(-1)!.until = this.service.now();
        seat.went = "left";
      }
      await this.tellChat(chat.id);
    }
  }

  // ---- What the members do ----

  /** The service said it saved this. */
  saved(message: Message): void {
    this.messages.set(message.id, message);
  }
  isSaved = (id: string) => this.messages.has(id);

  /** They've read up to here, and the service said it knows. */
  hasRead(memberId: string, chatId: string, upTo: string): void {
    const seat = this.chat(chatId).seats.get(memberId);
    const n = this.messages.get(upTo)?.n;
    if (seat && n !== undefined) seat.readTo = Math.max(seat.readTo, n);
  }

  // ---- What everyone should see ----

  /** The members who can still get in. */
  who = () =>
    [...this.members.values()]
      .filter(({ isDeleted, mayUse }) => mayUse && !isDeleted)
      .map(({ who }) => who);
  chatsOf = (memberId: string) =>
    [...this.chats.values()]
      .filter((chat) => chat.seats.get(memberId)?.went === null)
      .map(({ id }) => id);
  size = (chatId: string) =>
    [...this.chat(chatId).seats.values()].filter(({ went }) => went === null)
      .length;

  isIn = (memberId: string, chatId: string) =>
    this.chat(chatId).seats.get(memberId)?.went === null;
  hasBlocked = (memberId: string, other: string) =>
    this.member(memberId).blocked.has(other);

  /** Every message, and who should still see it. */
  whoSees(): Saved[] {
    return [...this.messages.values()].map((message) => ({
      id: message.id,
      chatId: message.chatId,
      n: message.n,
      readers: [...this.chat(message.chatId).seats.values()]
        .filter((seat) => this.sees(seat, message))
        .map(({ who }) => who.memberId),
    }));
  }

  /** What each member hasn't read. Nobody mutes or archives anything here. */
  whatsNew(): Unread[] {
    return this.who().map(({ memberId }) => {
      const chats: Record<string, number> = {};
      for (const { chatId, by, n, ...rest } of this.messages.values()) {
        const seat = this.chat(chatId).seats.get(memberId);
        if (!seat || by === memberId || n <= seat.readTo) continue;
        if (this.sees(seat, { chatId, by, n, ...rest }))
          chats[chatId] = (chats[chatId] ?? 0) + 1;
      }
      return { memberId, chats, counted: Object.keys(chats).length };
    });
  }

  private sees({ who, stays, went }: Seat, { by, at }: Message): boolean {
    const member = this.member(who.memberId);
    if (member.isDeleted || !member.mayUse) return false;
    if (member.blocked.has(by)) return false;
    // Leaving takes the whole chat off their list.
    if (went === "left") return false;
    return stays.some(
      ({ from, until }) => at >= from && (until === null || at < until),
    );
  }

  // ---- Telling the service ----

  private async tellMember(memberId: string): Promise<void> {
    const member = this.member(memberId);
    member.version += 1;
    const { who, version, blocked, isDeleted } = member;
    await this.service.call("member", memberId, {
      version,
      name: who.name,
      mayUse: member.mayUse && !isDeleted,
      maySend: !isDeleted,
      showSeen: true,
      showOnline: true,
      blocked: [...blocked],
      devices: [],
      push: false,
    });
  }

  private async tellChat(chatId: string, lines: Line[] = []): Promise<void> {
    const chat = this.chat(chatId);
    chat.version += 1;
    const { kind, seats } = chat;
    await this.service.call("chat", chatId, {
      state: {
        version: chat.version,
        kind,
        name: chat.name,
        description: null,
        photo: null,
        takesMessages: this.takesMessages(chat),
        everyone: chat.everyone,
        event: kind === "event" ? { kind: "event", id: chatId } : null,
        startedBy: chat.startedBy,
        settings: kind === "chapter" ? CHAPTER_START : null,
        readOnly: null,
        people: [...seats.values()].map((seat): ChatPerson => ({
          memberId: seat.who.memberId,
          name: seat.who.name,
          isAdmin: seat.isAdmin,
          inChat: seat.went === null,
          leftHow: seat.went,
          gone: this.member(seat.who.memberId).isDeleted
            ? "account-deleted"
            : null,
          periods: seat.stays,
          lets: kind === "chapter" ? ["write", "react", "add"] : [],
        })),
      },
      lines,
    });
  }

  /** A block shuts the one-to-one between them, and says nothing of why. */
  private async tellBetween(one: string, other: string): Promise<void> {
    for (const chat of this.chats.values())
      if (
        chat.kind === "direct" &&
        chat.seats.has(one) &&
        chat.seats.has(other)
      )
        await this.tellChat(chat.id);
  }

  private takesMessages({ kind, seats }: Chat): boolean {
    if (kind !== "direct") return true;
    const [a, b] = [...seats.keys()].map((id) => this.member(id));
    if (!a || !b) return false;
    return (
      [a, b].every(({ isDeleted, mayUse }) => mayUse && !isDeleted) &&
      !a.blocked.has(b.who.memberId) &&
      !b.blocked.has(a.who.memberId)
    );
  }

  private line(what: "added" | "left" | "removed", memberIds: string[]): Line {
    return {
      what,
      memberIds,
      key: crypto.randomUUID(),
      at: this.service.now(),
    };
  }

  private chat(id: string): Chat {
    const chat = this.chats.get(id);
    if (!chat) throw new Error("The record has no such chat.");
    return chat;
  }

  private member(id: string): Member {
    const member = this.members.get(id);
    if (!member) throw new Error("The record has no such member.");
    return member;
  }
}
