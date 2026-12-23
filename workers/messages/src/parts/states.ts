import type {
  ChatPerson,
  ChatState,
  Line,
  MemberState,
  ServiceSettings,
} from "../../../../lib/messages/contract.ts";
import type { Chapter, Part } from "../part.ts";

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
    `INSERT OR REPLACE INTO chats
       (id, version, kind, name, description, photo, takes_messages, everyone,
        event, settings, read_only, size)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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

/** Writes only the places that changed: one change resends everyone's. */
function savePeople(
  sql: SqlStorage,
  chatId: string,
  people: readonly ChatPerson[],
): void {
  const before = new Map(
    sql
      .exec<{ member_id: string } & ReturnType<typeof seatOf>>(
        "SELECT member_id, here, admin, lets, left_how, gone, periods FROM seats WHERE chat_id = ?",
        chatId,
      )
      .toArray()
      .map(({ member_id, ...seat }) => [member_id, seat]),
  );
  for (const person of people) {
    const was = before.get(person.memberId);
    before.delete(person.memberId);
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
    if (was && JSON.stringify(was) === JSON.stringify(seat)) continue;
    sql.exec(
      `INSERT INTO seats (member_id, chat_id, here, admin, lets, left_how, gone, periods)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET here = excluded.here, admin = excluded.admin,
         lets = excluded.lets, left_how = excluded.left_how, gone = excluded.gone,
         periods = excluded.periods`,
      person.memberId,
      chatId,
      seat.here,
      seat.admin,
      seat.lets,
      seat.left_how,
      seat.gone,
      seat.periods,
    );
  }
  // HQ sends everyone who is or was in it, so anyone else has no place there.
  for (const memberId of before.keys())
    sql.exec(
      "DELETE FROM seats WHERE member_id = ? AND chat_id = ?",
      memberId,
      chatId,
    );
}

/** Saves a line unless its key is there, and passes it on. */
function saveLine(
  { sql, tellChat }: Chapter,
  chatId: string,
  line: Line,
): void {
  const [saved] = sql.exec<{ n: number }>(
    `INSERT INTO messages (chat_id, n, id, kind, sent_at, line)
     SELECT ?1, COALESCE(MAX(n), 0) + 1, ?2, 'line', ?3, ?4
       FROM messages WHERE chat_id = ?1
     ON CONFLICT (id) DO NOTHING
     RETURNING n`,
    chatId,
    line.key,
    line.at,
    JSON.stringify(line),
  );
  if (!saved) return;
  const { n } = saved;
  tellChat(chatId, line.at, () => ({
    type: "message",
    item: { kind: "line", id: line.key, chatId, n, at: line.at, line },
  }));
}

function chat(
  chapter: Chapter,
  chatId: string,
  { state, lines }: { state: ChatState; lines: Line[] },
): { version: number } {
  const { sql } = chapter;
  const before = held(sql, "chats", chatId);
  const newer = before === null || state.version > before;
  if (newer) {
    saveChat(sql, chatId, state);
    savePeople(sql, chatId, state.people);
  }
  // Whatever its version: a line that came late still happened.
  for (const line of lines) saveLine(chapter, chatId, line);
  return { version: newer ? state.version : before };
}

function member(
  { sql, end }: Chapter,
  memberId: string,
  state: MemberState,
): { version: number } {
  const before = held(sql, "members", memberId);
  if (before !== null && state.version <= before) return { version: before };
  sql.exec(
    `INSERT INTO members (id, version, name, may_use, may_send, show_seen,
       show_online, blocked, devices, push)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET version = excluded.version, name = excluded.name,
       may_use = excluded.may_use, may_send = excluded.may_send,
       show_seen = excluded.show_seen, show_online = excluded.show_online,
       blocked = excluded.blocked, devices = excluded.devices,
       push = excluded.push`,
    memberId,
    state.version,
    state.name,
    flag(state.mayUse),
    flag(state.maySend),
    flag(state.showSeen),
    flag(state.showOnline),
    JSON.stringify(state.blocked),
    JSON.stringify(state.devices),
    flag(state.push),
  );
  if (!state.mayUse) end(memberId, Date.now());
  return { version: state.version };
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
    `INSERT OR REPLACE INTO settings (one, version, app_url, app_name, space_bytes, posthog)
     VALUES (1, ?, ?, ?, ?, ?)`,
    sent.version,
    sent.appUrl ?? null,
    sent.appName ?? null,
    sent.spaceBytes ?? null,
    json(sent.posthog),
  );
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
