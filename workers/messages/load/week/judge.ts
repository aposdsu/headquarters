// What a rehearsed week left behind, and whether Messages lived through it.

/** One message the service saved, in the rehearsal's own record. */
export type Saved = {
  id: string;
  chatId: string;
  /** Its number in the chat, which is the order everyone should see. */
  n: number;
  /**
   * Everyone who should have it, the one who wrote it included. Worked out from
   * who was in the chat when it was sent, never from what the service answered.
   */
  readers: readonly string[];
};

/** One chat as a device shows it, once it has loaded all there is. */
export type ShownChat = {
  chatId: string;
  /** The ids of its messages, from the top. */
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
};

/** The day the free plan's limit was reached. */
export type Pause = {
  /** Devices that were on, and how many of them said until when it's paused. */
  devices: number;
  said: number;
  /** What was written while it was paused. */
  typed: number;
  /** Of that, what was still on screen during the pause, and sent the day after. */
  kept: number;
  sentAfter: number;
  /** Devices that connected again by themselves the day after. */
  back: number;
};

/** One of the free plan's daily limits, and what one day used of it. */
export type Used = { what: string; used: number; limit: number };
export type Day = {
  /** "estimate" is the busy day the plan was made for. The others are only told. */
  name: string;
  held: boolean;
  members: number;
  messages: number;
  uses: readonly Used[];
};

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
  /** What had to happen at least once, and how often it did. */
  happened: Readonly<Record<string, number>>;
  /** Anything that went wrong, in words with no secret in them. */
  problems: readonly string[];
};

export type Check = { name: string; passed: boolean; found: string };

/** Whether Messages lived through the week. */
export function judge(week: Week): { passed: boolean; checks: Check[] } {
  throw new Error(`Not written yet (seed ${week.seed}).`);
}
