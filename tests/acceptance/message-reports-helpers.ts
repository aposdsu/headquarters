// Reports put straight into the e2e database, for the Message reports pages. Each
// has its own members and chat with made-up words. Rows are written with SQL, so
// the helpers don't depend on how the code names the columns.
import { randomUUID } from "node:crypto";
import { getDb } from "../../server/db/index.ts";
import { makeMember, tag } from "./roster-helpers";

export const sql = async <T>(text: string, values: unknown[] = []) =>
  (await getDb().$client.query(text, values)).rows as T[];

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Someone with a sign-in, and the full name HQ shows for them. */
export async function makePerson(firstName: string) {
  const member = await makeMember({
    firstName,
    lastName: `Rep${tag()}`,
    signIn: true,
  });
  return { ...member, firstName, name: `${firstName} ${member.lastName}` };
}
export type Person = { id: string; name: string; firstName: string };

export async function memberByEmail(email: string): Promise<Person> {
  const [row] = await sql<{
    id: string;
    first_name: string;
    last_name: string;
  }>("select id, first_name, last_name from members where email = $1", [email]);
  return {
    id: row!.id,
    firstName: row!.first_name,
    name: `${row!.first_name} ${row!.last_name}`,
  };
}

const made: { reports: string[]; chats: string[]; members: string[] } = {
  reports: [],
  chats: [],
  members: [],
};

/** Takes away what the last test made, since officers see every report. */
export async function removeReports() {
  await sql(
    "delete from message_sending_off where member_id = any($1::uuid[])",
    [made.members],
  );
  await sql("delete from message_reports where id = any($1::uuid[])", [
    made.reports,
  ]);
  await sql("delete from chats where id = any($1::uuid[])", [made.chats]);
  made.reports = [];
  made.chats = [];
  made.members = [];
}

async function makeChat(
  kind: "direct" | "group",
  people: Person[],
  name: string | null = null,
  description: string | null = null,
) {
  const id = randomUUID();
  await sql(
    `insert into chats (id, kind, name, description, people_key)
     values ($1, $2, $3, $4, $5)`,
    [id, kind, name, description, `made-up-${id}`],
  );
  for (const person of people) {
    await sql(
      `insert into chat_members (chat_id, member_id, sees_from)
       values ($1, $2, now() - interval '30 days')`,
      [id, person.id],
    );
  }
  made.chats.push(id);
  return id;
}

/** A few days ago at midday in the chapter's zone, never on a leap day. */
function aFewDaysAgo() {
  const at = new Date(Date.now() - 3 * DAY);
  at.setUTCHours(20, 0, 0, 0);
  if (at.getUTCMonth() === 1 && at.getUTCDate() === 29) {
    at.setTime(at.getTime() - DAY);
  }
  return at;
}

/** The day HQ deletes a report made then: a year on, as "Mar 15, 2028". */
export function deletedOn(createdAt: Date) {
  const day = new Date(createdAt);
  day.setUTCFullYear(day.getUTCFullYear() + 1);
  return day.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/Los_Angeles",
  });
}

export type Said = {
  from: Person;
  text: string;
  was?: string;
  gone?: "deleted" | "removed";
};

type Made = Awaited<ReturnType<typeof makePerson>>;

type Common = {
  reporter?: Made;
  reason?: "harassment" | "unsafe" | "spam" | "other";
  note?: string | null;
  /** Already removed from the chat by this person. */
  removedBy?: Person;
};

/**
 * A report of the last of these messages. Without any, the reported member says
 * something unkind after two ordinary lines, the last of them edited.
 */
export async function makeReport(
  input: Common & { reported?: Person; said?: Said[] } = {},
) {
  const reporter = input.reporter ?? (await makePerson("Zoe"));
  const reported = input.reported ?? (await makePerson("Ryan"));
  const t = tag();
  const said: Said[] = input.said ?? [
    { from: reported, text: `Are you coming to the blorp session ${t}?` },
    { from: reporter, text: `Please stop ${t}.` },
    {
      from: reported,
      text: `Nobody wants your zindle there ${t}.`,
      was: `Nobody likes your zindle ${t}.`,
    },
  ];
  const createdAt = aFewDaysAgo();
  const messages = said.map((one, i) => {
    const at = createdAt.getTime() - (said.length - i) * MINUTE;
    return {
      id: randomUUID(),
      from: one.from.id,
      at,
      text: one.text,
      earlier: one.was ? [{ text: one.was, until: at + 1000 }] : [],
      gone: one.gone ?? null,
      eventId: null,
      poll: null,
      files: [],
    };
  });
  const chatId = await makeChat("direct", [reporter, reported]);
  const id = randomUUID();
  const note =
    input.note === undefined ? `Third time this week ${t}` : input.note;
  await sql(
    `insert into message_reports (id, kind, chat_id, messages,
       reporter_member_id, reported_member_id, reason, note, created_at,
       message_removed_at, message_removed_by_member_id)
     values ($1, 'message', $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      id,
      chatId,
      JSON.stringify(messages),
      reporter.id,
      reported.id,
      input.reason ?? "harassment",
      note,
      createdAt,
      input.removedBy ? new Date() : null,
      input.removedBy?.id ?? null,
    ],
  );
  made.reports.push(id);
  made.members.push(reported.id);
  return { id, reporter, reported, said, note, createdAt };
}

/** A report of a group's name and description, both set by one member. */
export async function makeGroupReport(input: { setter?: Person } = {}) {
  const reporter = await makePerson("Zoe");
  const setter = input.setter ?? (await makePerson("Ryan"));
  const t = tag();
  const group = `Gloop formal ${t}`;
  const description = `Snorf words about the group ${t}`;
  const createdAt = aFewDaysAgo();
  const set = {
    memberId: setter.id,
    at: new Date(createdAt.getTime() - DAY).toISOString(),
  };
  const chatId = await makeChat(
    "group",
    [reporter, setter],
    group,
    description,
  );
  const id = randomUUID();
  await sql(
    `insert into message_reports (id, kind, chat_id, messages, group_details,
       reporter_member_id, reason, created_at)
     values ($1, 'group', $2, '[]', $3, $4, 'other', $5)`,
    [
      id,
      chatId,
      JSON.stringify({
        name: { value: group, ...set },
        description: { value: description, ...set },
      }),
      reporter.id,
      createdAt,
    ],
  );
  made.reports.push(id);
  made.members.push(setter.id);
  return { id, reporter, setter, group, description, createdAt };
}

/** Sending turned off with no report kept, as it is once the report is gone. */
export async function turnedOff(member: Person, by: Person, at = new Date()) {
  await sql(
    `insert into message_sending_off
       (member_id, turned_off_at, turned_off_by_member_id)
     values ($1, $2, $3)
     on conflict (member_id) do nothing`,
    [member.id, at, by.id],
  );
  made.members.push(member.id);
}
