// What a rehearsed week left behind, and whether Messages lived through it.

/** One message the service saved, in the rehearsal's own record. */
export type Saved = {
  id: string;
  chatId: string;
  /** Its number in the chat, which is the order everyone should see. */
  n: number;
  /**
   * Everyone who should still see it at the end, the one who wrote it included.
   * Someone removed keeps what came before, and someone who blocked its writer
   * has it hidden. Worked out from the rehearsal's own record of who was where
   * and when, never from what the service answered. One that was erased, as with
   * a deleted account, isn't in the record at all.
   */
  readers: readonly string[];
};

/** One chat as a device shows it, once it has loaded all there is. */
export type ShownChat = {
  chatId: string;
  /** The ids of the messages it shows, from the top, without hidden ones. */
  messages: readonly string[];
  unread: number;
};

/** One device's screen data at the end, back online and with nothing on its way. */
export type Device = {
  id: string;
  memberId: string;
  chats: readonly ShownChat[];
  /** The number the menu shows. */
  unreadChats: number;
  /** Messages that came as new more than once over one connection. */
  repeats: number;
};

/** What the rehearsal's own record says a member hasn't read, by chat. */
export type Unread = {
  memberId: string;
  chats: Readonly<Record<string, number>>;
  /** Of those chats, how many the menu counts: not muted or archived ones. */
  counted: number;
};

/** Something someone wrote, and where it was at the end. */
export type Typed = {
  id: string;
  memberId: string;
  /**
   * "sent": it's saved. "waiting": it's on screen, still to go. "not-sent": it's
   * on screen and says so. "in-box": it's still in the message box. "deleted":
   * they took it away themselves. "dropped": they had signed out, which clears
   * what was typed. "gone": it's nowhere, and nobody told them.
   */
  end:
    "sent" | "waiting" | "not-sent" | "in-box" | "deleted" | "dropped" | "gone";
};

/**
 * Two members who did the same things in the same chats, one of them blocked.
 * What each was sent, in order, with names, ids and times taken out.
 */
export type Twins = {
  blocked: readonly string[];
  other: readonly string[];
  /** Places in the list where being blocked is meant to look different. */
  meant: readonly number[];
  /**
   * What the two wrote, and whether the one who blocked had the block in force
   * then, by their own screen data.
   */
  wrote: readonly { id: string; inForce: boolean }[];
};

/** The day the free plan's limit was reached. */
export type Pause = {
  /** Devices that were on, and how many of them said until when it's paused. */
  devices: number;
  said: number;
  /** What was written while it was paused. */
  typed: readonly string[];
  /** What was still on its writer's screen during the pause. */
  kept: readonly string[];
  /** What was sent the day after. */
  sentAfter: readonly string[];
  /** Devices that connected again by themselves the day after. */
  back: number;
};

/** The free plan's daily limits. */
export type Limit =
  | "requests to the Worker"
  | "requests to the object"
  | "rows read"
  | "rows written"
  | "run time";

/** What one day used of each limit. */
export type Day = {
  /** "estimate" is the busy day the plan was made for. */
  name: string;
  /** Whether it has to stay under the share. The others are only told. */
  held: boolean;
  members: number;
  messages: number;
  uses: Readonly<Record<Limit, { used: number; limit: number }>>;
};

/** What has to happen at least once, or the week proves nothing about it. */
export type Happening =
  | "lost connection while sending"
  | "more written while it was down"
  | "phone asleep past 12 hours"
  | "slow network"
  | "sent twice"
  | "two tabs"
  | "signed out in one tab"
  | "removed while writing"
  | "came back to a chat"
  | "blocked while writing"
  | "account deleted while writing"
  | "chat at 500 people"
  | "501st person tried"
  | "restart with people connected"
  | "daily limit reached"
  | "the day after the limit";

export type Week = {
  /** Repeats the random part exactly. */
  seed: number;
  saved: readonly Saved[];
  devices: readonly Device[];
  unread: readonly Unread[];
  typed: readonly Typed[];
  twins: readonly Twins[];
  pause: Pause;
  days: readonly Day[];
  /** How often each did. */
  happened: Readonly<Record<Happening, number>>;
  /** Anything that went wrong, in words with no secret in them. */
  problems: readonly string[];
};

export type Check = { name: string; passed: boolean; found: string };

/** What a held day has to stay under, of each limit. */
const SHARE = 0.6;
/** The least a busy day is, by the plan's own estimate. */
const ESTIMATE = { name: "estimate", members: 100, messages: 1_600 };

const twice = (ids: readonly string[]) => {
  const seen = new Set<string>();
  return [...new Set(ids.filter((id) => seen.size === seen.add(id).size))];
};

/** What's wrong with the messages one device shows. */
function wrongOn(device: Device, saved: ReadonlyMap<string, Saved>): string[] {
  const { id, memberId, chats, repeats } = device;
  const wrong = twice(chats.map((chat) => chat.chatId)).map(
    (chatId) => `${chatId} is listed twice on ${id}`,
  );
  const shown = new Set<string>();
  for (const { chatId, messages } of chats) {
    const at = `in ${chatId} on ${id}`;
    for (const messageId of twice(messages))
      wrong.push(`${messageId} is there twice ${at}`);
    let last = -Infinity;
    for (const messageId of new Set(messages)) {
      const message = saved.get(messageId);
      if (!message) {
        wrong.push(`${messageId} isn't in the record, but is ${at}`);
      } else if (message.chatId !== chatId) {
        wrong.push(`${messageId} is from ${message.chatId}, but is ${at}`);
      } else if (!message.readers.includes(memberId)) {
        wrong.push(`${messageId} isn't for ${memberId}, but is ${at}`);
      } else {
        shown.add(messageId);
        if (message.n < last) wrong.push(`${messageId} is out of order ${at}`);
        last = Math.max(last, message.n);
      }
    }
  }
  for (const { id: messageId, chatId, readers } of saved.values())
    if (readers.includes(memberId) && !shown.has(messageId))
      wrong.push(`${messageId} is missing in ${chatId} on ${id}`);
  if (repeats > 0) wrong.push(`${repeats} came as new more than once on ${id}`);
  return wrong;
}

/** What's wrong with the rehearsal's own record, which all else goes by. */
function wrongRecord({ saved, devices }: Week): string[] {
  const wrong = [
    ...twice(saved.map(({ id }) => id)).map((id) => `${id} is there twice`),
    ...twice(saved.map(({ chatId, n }) => `${n} in ${chatId}`)).map(
      (number) => `two messages have number ${number}`,
    ),
  ];
  const seen = new Set(devices.map(({ memberId }) => memberId));
  for (const reader of new Set(saved.flatMap((message) => message.readers)))
    if (!seen.has(reader)) wrong.push(`${reader} has no device to look at`);
  if (saved.length === 0) wrong.push("nothing was saved");
  if (devices.length === 0) wrong.push("there are no devices");
  return wrong;
}

const MOST_COUNTED = 100;

function wrongCounts({ devices, unread }: Week): string[] {
  const records = new Map(unread.map((record) => [record.memberId, record]));
  return devices.flatMap(({ id, memberId, chats, unreadChats }) => {
    const record = records.get(memberId);
    if (!record) return [`${memberId} has no record of what's unread`];
    const wrong: string[] = [];
    const shown = new Map(chats.map((chat) => [chat.chatId, chat.unread]));
    for (const chatId of new Set([
      ...shown.keys(),
      ...Object.keys(record.chats),
    ])) {
      const found = shown.get(chatId) ?? 0;
      // Screens say "99+" from 100, so the service counts no further.
      const should = Math.min(record.chats[chatId] ?? 0, MOST_COUNTED);
      if (found !== should)
        wrong.push(`${chatId} says ${found} and not ${should} on ${id}`);
    }
    if (unreadChats !== record.counted)
      wrong.push(
        `the menu says ${unreadChats} and not ${record.counted} on ${id}`,
      );
    return wrong;
  });
}

function wrongTyped({ typed, saved }: Week): string[] {
  const kept = new Set(saved.map(({ id }) => id));
  return typed.flatMap(({ id, memberId, end }) => {
    const it = `${id} of ${memberId}`;
    if (end === "gone" || end === "waiting") return [`${it} is ${end}`];
    if (end === "sent" && !kept.has(id))
      return [`${it} says it's sent, and isn't in the record`];
    if ((end === "not-sent" || end === "in-box") && kept.has(id))
      return [`${it} is saved, and shown as ${end}`];
    return [];
  });
}

function wrongTwins({ twins }: Week): string[] {
  if (twins.length === 0) return ["there are no twins"];
  return twins.flatMap(({ blocked, other, meant, wrote }, i) => {
    const pair = `pair ${i + 1}`;
    const wrong = wrote
      .filter(({ inForce }) => !inForce)
      .map(({ id }) => `${pair} wrote ${id} with no block in force`);
    if (wrote.length === 0) wrong.push(`${pair} wrote nothing`);
    if (blocked.length === 0 && other.length === 0)
      wrong.push(`${pair} was sent nothing`);
    for (let at = 0; at < Math.max(blocked.length, other.length); at += 1)
      if (blocked[at] !== other[at] && !meant.includes(at))
        wrong.push(
          `${pair}, place ${at}: ${blocked[at] ?? "nothing"} to the one blocked, ${other[at] ?? "nothing"} to the other`,
        );
    return wrong;
  });
}

function wrongPause({ pause }: Week): string[] {
  const { devices, said, back, typed, kept, sentAfter } = pause;
  const wrong: string[] = [];
  if (devices === 0) wrong.push("no device was on");
  if (said !== devices) wrong.push(`${said} of ${devices} devices said so`);
  if (back !== devices) wrong.push(`${back} of ${devices} devices came back`);
  if (typed.length === 0) wrong.push("nothing was written");
  for (const id of twice(typed)) wrong.push(`${id} counted twice as written`);
  for (const [what, ids] of [
    ["kept", kept],
    ["sent the day after", sentAfter],
  ] as const) {
    const odd = [
      ...typed.filter((id) => !ids.includes(id)).map((id) => `${id} wasn't`),
      ...ids.filter((id) => !typed.includes(id)).map((id) => `${id} too`),
      ...twice(ids).map((id) => `${id} twice`),
    ];
    if (odd.length > 0) wrong.push(`${what}: ${odd.join(", ")}`);
  }
  return wrong;
}

const usesOf = ({ uses }: Day) =>
  Object.entries(uses).map(([what, { used, limit }]) => ({
    used,
    limit,
    words: `${what} ${used} of ${limit} (${((used / limit) * 100).toFixed(1)}%)`,
  }));

function wrongDays({ days }: Week): string[] {
  const { name, members, messages } = ESTIMATE;
  const wrong: string[] = [];
  const estimate = days.find((day) => day.held && day.name === name);
  if (!estimate) wrong.push(`the "${name}" day isn't there and held`);
  else if (estimate.members < members || estimate.messages < messages)
    wrong.push(
      `the "${name}" day had ${estimate.members} members and ${estimate.messages} messages, and needs ${members} and ${messages}`,
    );
  for (const day of days)
    if (day.held)
      for (const { used, limit, words } of usesOf(day))
        if (!(used < limit * SHARE)) wrong.push(`${day.name}: ${words}`);
  return wrong;
}

/** Whether Messages lived through the week. */
export function judge(week: Week): { passed: boolean; checks: Check[] } {
  const saved = new Map(week.saved.map((message) => [message.id, message]));
  const happened = Object.entries(week.happened);
  const check = (name: string, wrong: readonly string[], right: string) => ({
    name,
    passed: wrong.length === 0,
    found: wrong.length === 0 ? right : wrong.join("; "),
  });
  const checks: Check[] = [
    check(
      "The rehearsal's own record holds together",
      wrongRecord(week),
      `${week.saved.length} messages, ${week.devices.length} devices`,
    ),
    check(
      "Every message is there once, in order, for its readers only",
      week.devices.flatMap((device) => wrongOn(device, saved)),
      "on every device",
    ),
    check(
      "Unread counts agree with the record",
      wrongCounts(week),
      "on every device",
    ),
    check(
      "Nothing typed was lost without a word",
      wrongTyped(week),
      `${week.typed.length} things typed`,
    ),
    check(
      "Nobody can tell they're blocked",
      wrongTwins(week),
      `${week.twins.length} pairs were sent the same`,
    ),
    check(
      "At the day's limit everyone is told, and it goes on the day after",
      wrongPause(week),
      `${week.pause.devices} devices, ${week.pause.typed.length} messages written meanwhile`,
    ),
    check(
      `A busy day stays under ${SHARE * 100}% of every limit`,
      wrongDays(week),
      "each day is below",
    ),
    check(
      "Everything that had to happen did",
      happened.filter(([, times]) => !(times > 0)).map(([what]) => what),
      happened.map(([what, times]) => `${what} ${times}`).join(", "),
    ),
    check("Nothing went wrong", week.problems, "no errors"),
  ];
  const passed = checks.every((one) => one.passed);
  // Told whatever the verdict: what each day used, and how to live it again.
  for (const day of week.days)
    checks.push({
      name: `${day.members} members, ${day.messages} messages${day.held ? "" : ", for comparison"}`,
      passed: true,
      found: `${day.name}: ${usesOf(day)
        .map(({ words }) => words)
        .join(", ")}`,
    });
  checks.push({ name: "Seed", passed: true, found: String(week.seed) });
  return { passed, checks };
}
