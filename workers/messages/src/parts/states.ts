import type {
  CallAnswer,
  CallBody,
  ChatPerson,
  ChatState,
  MemberState,
  ServiceSettings,
  ShownLine,
} from "../../../../lib/messages/contract.ts";
import { outSince } from "../../../../lib/messages/may.ts";
import { isErased } from "../erased.ts";
import { measureTo } from "../measure.ts";
import { newestNumber, nextNumber, numberBefore } from "../numbers.ts";
import type { Chapter, Part } from "../part.ts";
import { mattersFor, mattersIn, tellDifference } from "../presence.ts";
import { knowsOf, showChat, unseenChat } from "../unseen.ts";
import { copiedOf, lookInCopy, restoreOf } from "../restoring.ts";
import { lookOf, peopleIn, youOf } from "../view.ts";
import type { Kept } from "../visible.ts";
import { LOST } from "./access.ts";
import { showChatPhoto } from "./files.ts";

const json = (value: unknown) => (value == null ? null : JSON.stringify(value));
const flag = (value: boolean) => (value ? 1 : 0);

/** The version kept, or null before the first. */
const held = (sql: SqlStorage, table: "chats" | "members", id: string) =>
  sql
    .exec<{ version: number }>(`SELECT version FROM ${table} WHERE id = ?`, id)
    .toArray()
    .at(0)?.version ?? null;

function saveChat(sql: SqlStorage, id: string, state: ChatState): void {
  sql.exec(
    `INSERT INTO chats
       (id, version, kind, name, description, photo, takes_messages, everyone,
        event, settings, read_only, size, started_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET version = excluded.version, kind = excluded.kind,
       name = excluded.name, description = excluded.description,
       photo = excluded.photo, takes_messages = excluded.takes_messages,
       everyone = excluded.everyone, event = excluded.event,
       settings = excluded.settings, read_only = excluded.read_only,
       size = excluded.size, started_by = excluded.started_by`,
    id,
    state.version,
    state.kind,
    state.name,
    state.description,
    state.photo,
    flag(state.takesMessages),
    flag(state.everyone),
    json(state.event),
    json(state.settings),
    json(state.readOnly),
    state.people.filter((person) => person.inChat).length,
    state.startedBy ?? null,
  );
}

const seatOf = (person: ChatPerson) => ({
  here: flag(person.inChat),
  admin: flag(person.isAdmin),
  lets: JSON.stringify(person.lets),
  left_how: person.leftHow,
  gone: person.gone,
  periods: JSON.stringify(person.periods),
});

/** Keeps how a chat looks now, for whoever is about to go. */
function keeper(
  sql: SqlStorage,
  chatId: string,
): (memberId: string) => string | null {
  const chat = lookOf(sql, chatId);
  let people: Kept["first"] | undefined;
  return (memberId) => {
    if (!chat) return null;
    people ??= peopleIn(sql, chatId);
    const first = people.filter((one) => one.memberId !== memberId).slice(0, 4);
    return JSON.stringify({ ...chat.look, first } satisfies Kept);
  };
}

const firstFrom = (periods: ChatPerson["periods"]) =>
  Math.min(...periods.map(({ from }) => from));

/**
 * Writes only the places that changed: one change resends everyone's. It keeps
 * how the chat looked for whoever goes, and answers with who was in it then.
 */
function savePeople(
  sql: SqlStorage,
  chatId: string,
  people: readonly ChatPerson[],
  keep: (memberId: string) => string | null,
): Set<string> {
  // Empty but while the chat is closed for a restore.
  const copied = copiedOf(sql, chatId);
  const cameBack = new Set(copied.back);
  const before = new Map(
    sql
      .exec<
        {
          member_id: string;
          kept: string | null;
          after_n: number;
          up_to_n: number | null;
        } & ReturnType<typeof seatOf>
      >(
        "SELECT member_id, here, admin, lets, left_how, gone, periods, kept, after_n, up_to_n FROM seats WHERE chat_id = ?",
        chatId,
      )
      .toArray()
      .map(({ member_id, kept, after_n, up_to_n, ...seat }) => [
        member_id,
        { kept, after_n, up_to_n, seat },
      ]),
  );
  const were = new Set(
    [...before].filter(([, { seat }]) => seat.here === 1).map(([id]) => id),
  );
  for (const person of people) {
    const was = before.get(person.memberId);
    before.delete(person.memberId);
    // Their place stays until all they wrote is erased, which goes by it, and
    // no state makes a new one, not even one from before that comes late.
    if (person.gone === "account-deleted" || isErased(sql, person.memberId))
      continue;
    // A name to go by. They may do nothing until HQ sends their own state, which
    // wins over this whatever its version.
    if (!was)
      sql.exec(
        `INSERT INTO members (id, version, name, may_use, may_send, show_seen,
           show_online, blocked, devices, push)
         VALUES (?, -1, ?, 0, 0, 0, 0, '[]', '[]', 0) ON CONFLICT DO NOTHING`,
        person.memberId,
        person.name,
      );
    const seat = seatOf(person);
    if (was && JSON.stringify(was.seat) === JSON.stringify(seat)) continue;
    // A state can be missed, so someone who came back and went again may never
    // have been seen in it: their periods are what says so.
    const sameStays = was?.seat.periods === seat.periods;
    const kept = seat.here
      ? null
      : sameStays
        ? was.kept
        : !was
          ? null
          : !cameBack.has(person.memberId)
            ? keep(person.memberId)
            : outSince(JSON.parse(was.seat.periods)) === null
              ? lookInCopy(sql, copied, person.memberId)
              : was.kept;
    const from = firstFrom(person.periods);
    const after =
      was && firstFrom(JSON.parse(was.seat.periods)) === from
        ? was.after_n
        : numberBefore(sql, chatId, from);
    // Nothing sent later is theirs while they're out.
    const upTo = seat.here
      ? null
      : ((sameStays ? was.up_to_n : null) ?? newestNumber(sql, chatId));
    sql.exec(
      `INSERT INTO seats (member_id, chat_id, here, admin, lets, left_how, gone,
         periods, kept, read_n, after_n, up_to_n)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET here = excluded.here, admin = excluded.admin,
         lets = excluded.lets, left_how = excluded.left_how, gone = excluded.gone,
         periods = excluded.periods, kept = excluded.kept,
         after_n = excluded.after_n, up_to_n = excluded.up_to_n`,
      person.memberId,
      chatId,
      seat.here,
      seat.admin,
      seat.lets,
      seat.left_how,
      seat.gone,
      seat.periods,
      kept,
      // None of what came before they did is new to them.
      was ? 0 : numberBefore(sql, chatId, person.periods.at(-1)?.from ?? 0),
      after,
      upTo,
    );
  }
  // HQ sends everyone who is or was in it, so anyone else has no place there.
  for (const memberId of before.keys())
    sql.exec(
      "DELETE FROM seats WHERE member_id = ? AND chat_id = ?",
      memberId,
      chatId,
    );
  return were;
}

/** Saves a line unless its key is there, and passes it on. */
export function saveLine(
  chapter: Chapter,
  chatId: string,
  line: ShownLine,
): void {
  const { sql } = chapter;
  const [saved] = sql.exec<{ n: number }>(
    `INSERT INTO messages (chat_id, n, id, kind, sent_at, line)
     VALUES (?, ?, ?, 'line', ?, ?)
     ON CONFLICT (id) DO NOTHING
     RETURNING n`,
    chatId,
    nextNumber(sql, chatId),
    line.key,
    line.at,
    JSON.stringify(line),
  );
  if (!saved) return;
  const { n } = saved;
  chapter.tellChat(chatId, { n, sentAt: line.at }, () => ({
    type: "message",
    item: { kind: "line", id: line.key, chatId, n, at: line.at, line },
  }));
}

/** Opens a chat that was closed for a restore, for everyone afresh. */
function reopen(chapter: Chapter, chatId: string): void {
  const { sql, connections, close } = chapter;
  sql.exec("DELETE FROM restores WHERE chat_id = ?", chatId);
  showChat(chapter, chatId, (place) => knowsOf(sql, place), {
    withPeople: true,
  });
  // What they have on screen is from before, and connecting again loads it.
  for (const one of connections.all())
    if (connections.attached(one).chatId === chatId) close(one, LOST);
}

function chat(
  chapter: Chapter,
  chatId: string,
  { state, lines, restored }: CallBody<"chat">,
): CallAnswer<"chat"> {
  const { sql } = chapter;
  const before = held(sql, "chats", chatId);
  const restore = restoreOf(sql, chatId);
  const asked =
    restore !== null && restore.opens_with !== null && restore.run === restored;
  // The one a restore asked for is taken again at the version held, because the
  // copy may have changed what HQ says. An older one never is.
  const newer =
    before === null ||
    state.version > before ||
    (asked && state.version === before);
  let were = new Set<string>();
  if (newer) {
    const keep = keeper(sql, chatId);
    const save = () => {
      were = savePeople(sql, chatId, state.people, keep);
      saveChat(sql, chatId, state);
    };
    if (mattersIn(sql, chatId, state))
      // HQ sends everyone who is or was in it.
      tellDifference(
        chapter,
        save,
        new Set(state.people.map((one) => one.memberId)),
      );
    else save();
    showChatPhoto(chapter, chatId, state.photo);
  }
  // Whatever its version: a line that came late still happened.
  for (const line of lines) saveLine(chapter, chatId, line);
  if (newer) {
    const unseen = unseenChat(sql, chatId);
    showChat(
      chapter,
      chatId,
      // The people in it, and whoever just went.
      ({ memberId, seat }) =>
        (seat.inChat || were.has(memberId)) &&
        (!unseen || unseen.startedBy === memberId),
      { withPeople: true },
    );
  }
  if (newer && (asked || restore?.opens_with === "newer"))
    reopen(chapter, chatId);
  else if (restore)
    return { version: newer ? state.version : before, closed: true };
  return { version: newer ? state.version : before };
}

const goneDevices = (sql: SqlStorage, memberId: string) =>
  new Set(
    sql
      .exec<{ gone_devices: string }>(
        "SELECT gone_devices FROM members WHERE id = ?",
        memberId,
      )
      .toArray()
      .flatMap((row) => JSON.parse(row.gone_devices) as string[]),
  );

function member(
  chapter: Chapter,
  memberId: string,
  state: MemberState,
): { version: number; gone?: string[] } {
  const { sql, tell, end } = chapter;
  if (isErased(sql, memberId)) return { version: state.version };
  const before = held(sql, "members", memberId);
  if (before !== null && state.version <= before) return { version: before };
  // HQ hears which of its devices are gone only from this answer, so it may send
  // them again until it has.
  const dead = goneDevices(sql, memberId);
  const gone = state.devices.map((d) => d.endpoint).filter((e) => dead.has(e));
  const save = () =>
    void sql.exec(
      `INSERT INTO members (id, version, name, may_use, may_send, show_seen,
       show_online, blocked, devices, push, gone_devices)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET version = excluded.version, name = excluded.name,
       may_use = excluded.may_use, may_send = excluded.may_send,
       show_seen = excluded.show_seen, show_online = excluded.show_online,
       blocked = excluded.blocked, devices = excluded.devices,
       push = excluded.push, gone_devices = excluded.gone_devices`,
      memberId,
      state.version,
      state.name,
      flag(state.mayUse),
      flag(state.maySend),
      flag(state.showSeen),
      flag(state.showOnline),
      JSON.stringify(state.blocked),
      JSON.stringify(state.devices.filter((d) => !dead.has(d.endpoint))),
      flag(state.push),
      JSON.stringify(gone),
    );
  if (mattersFor(sql, memberId, state)) tellDifference(chapter, save);
  else save();
  tell(memberId, { type: "you", you: youOf(sql, memberId) });
  if (!state.mayUse) end(memberId, Date.now());
  return { version: state.version, ...(gone.length > 0 && { gone }) };
}

function settings(
  { sql }: Chapter,
  _about: string,
  sent: ServiceSettings,
): { version: number } {
  const [before] = sql.exec<{ version: number }>(
    "SELECT version FROM settings",
  );
  if (before && sent.version <= before.version)
    return { version: before.version };
  sql.exec(
    `INSERT INTO settings (one, version, app_url, app_name, app_bypass, space_bytes, posthog)
     VALUES (1, ?, ?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET version = excluded.version,
       app_url = excluded.app_url, app_name = excluded.app_name, app_bypass = excluded.app_bypass,
       space_bytes = excluded.space_bytes, posthog = excluded.posthog`,
    sent.version,
    sent.appUrl ?? null,
    sent.appName ?? null,
    sent.appBypass ?? null,
    sent.spaceBytes ?? null,
    json(sent.posthog),
  );
  measureTo(sent.posthog ?? null);
  return { version: sent.version };
}

/**
 * What HQ sends about chats, members and the service. It always sends the whole
 * state with a version, so one that comes twice or late changes nothing.
 */
export default {
  name: "states",
  calls: { chat, member, settings },
} satisfies Part;
